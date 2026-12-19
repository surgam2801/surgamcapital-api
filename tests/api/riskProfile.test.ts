import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { riskProfiles } from "../../drizzle/schema";
import { openDb } from "../../server/api/db";
import { assess, horizonFor, modelPortfolio, tierFor, type Answers } from "../../server/api/riskProfile";
import { signUp, startApi, type Harness } from "./harness";

// The sample client in the risk-profile sheet: capacity 15, tolerance 9.
const SAMPLE: Answers = { age: 1, incomeStability: 4, dependants: 3, emergencyFund: 1, emiShare: 4, netWorthShare: 2, experience: 1, marketFall: 3, tradeOff: 2, lossPeriod: 1, objective: 1, swings: 1 };
const all = (n: number) => Object.fromEntries(Object.keys(SAMPLE).map((k) => [k, n])) as Answers;

describe("scoring", () => {
  it("matches the sample client, and lets the lower score decide", () => {
    expect(assess(SAMPLE)).toEqual({ capacityScore: 15, toleranceScore: 9, score: 9, tier: "CONSERVATIVE" });
    expect(modelPortfolio("CONSERVATIVE", 5)).toBe("RETIREE");
    // The other way round: willing to take risk, but unable to afford it.
    const eager: Answers = { ...all(4), age: 1, incomeStability: 1, dependants: 1, emergencyFund: 1, emiShare: 1, netWorthShare: 1 };
    expect(assess(eager)).toMatchObject({ capacityScore: 6, toleranceScore: 24, tier: "CONSERVATIVE" });
  });

  it("puts every score in a band", () => {
    expect([6, 10, 11, 15, 16, 19, 20, 24].map(tierFor)).toEqual(["CONSERVATIVE", "CONSERVATIVE", "MODERATE", "MODERATE", "MODERATELY_AGGRESSIVE", "MODERATELY_AGGRESSIVE", "AGGRESSIVE", "AGGRESSIVE"]);
  });

  it("maps profile and horizon to a model portfolio", () => {
    expect([0, 2, 3, 4, 5, 6, 7, 30].map(horizonFor)).toEqual(["UNDER_3", "UNDER_3", "FROM_3_TO_5", "FROM_3_TO_5", "FROM_5_TO_7", "FROM_5_TO_7", "FROM_7", "FROM_7"]);
    const row = (tier: Parameters<typeof modelPortfolio>[0]) => [2, 3, 5, 7].map((y) => modelPortfolio(tier, y));
    expect(row("CONSERVATIVE")).toEqual(["SHORT_TERM_GOAL", "RETIREE", "RETIREE", "RETIREE"]);
    expect(row("MODERATE")).toEqual(["SHORT_TERM_GOAL", "RETIREE", "GROWTH_LITE", "GROWTH"]);
    expect(row("MODERATELY_AGGRESSIVE")).toEqual(["SHORT_TERM_GOAL", "RETIREE", "GROWTH_LITE", "GROWTH"]);
    expect(row("AGGRESSIVE")).toEqual(["SHORT_TERM_GOAL", "RETIREE", "GROWTH", "GROWTH"]);
  });
});

describe("/investors/me/risk-profile", () => {
  const PATH = "/investors/me/risk-profile";
  let h: Harness;
  beforeAll(async () => {
    h = await startApi();
  });
  afterAll(() => h.close());
  beforeEach(() => h.setNow("2026-12-12T06:00:00Z"));

  it("is empty at first, then shows the newest profile and keeps the older ones", async () => {
    const { token } = await signUp(h);
    expect((await h.call("GET", PATH, { token })).body.data).toEqual({ profile: null });
    for (const [name, targetYear] of [["Trip", 2028], ["Car", 2031], ["Retirement", 2050]] as const) {
      await h.call("POST", "/goals", { token, body: { name, targetYear, targetAmount: 500_000 } });
    }
    const first = await h.call("POST", PATH, { token, body: { answers: SAMPLE } });
    expect(first.status).toBe(201);
    expect(first.body.data.profile).toMatchObject({
      tier: "CONSERVATIVE",
      capacity: { score: 15, tier: "MODERATE" },
      tolerance: { score: 9, tier: "CONSERVATIVE" },
      validUntil: "2027-12-12",
      expired: false,
    });
    await h.call("POST", PATH, { token, body: { answers: all(4) } });
    const { profile } = (await h.call("GET", PATH, { token })).body.data;
    expect(profile.tier).toBe("AGGRESSIVE");
    expect(profile.goals.map((g: any) => [g.name, g.years, g.modelPortfolio])).toEqual([["Trip", 2, "SHORT_TERM_GOAL"], ["Car", 5, "GROWTH"], ["Retirement", 24, "GROWTH"]]);
    expect(await h.deps.db.select().from(riskProfiles)).toHaveLength(2);
  });

  it("says when the profile has expired", async () => {
    const { token } = await signUp(h);
    await h.call("POST", PATH, { token, body: { answers: all(2) } });
    // Moved by hand, because the access token would expire long before the profile.
    await h.deps.db.update(riskProfiles).set({ expiresAt: new Date("2026-12-12T05:59:00Z") });
    expect((await h.call("GET", PATH, { token })).body.data.profile.expired).toBe(true);
  });

  it("refuses missing, unknown and out-of-range answers, and signed-out callers", async () => {
    const { token } = await signUp(h);
    const { age: _age, ...missing } = SAMPLE;
    for (const answers of [missing, { ...SAMPLE, age: 5 }, { ...SAMPLE, age: 0 }, { ...SAMPLE, age: 2.5 }, { ...SAMPLE, extra: 1 }]) {
      expect((await h.call("POST", PATH, { token, body: { answers } })).body.error?.code).toBe("VALIDATION_ERROR");
    }
    expect((await h.call("GET", PATH, { token })).body.data.profile).toBeNull();
    expect((await h.call("GET", PATH)).status).toBe(401);
  });

  it("shows nobody else's profile", async () => {
    const [a, b] = [await signUp(h), await signUp(h)];
    await h.call("POST", PATH, { token: a.token, body: { answers: SAMPLE } });
    expect((await h.call("GET", PATH, { token: b.token })).body.data.profile).toBeNull();
  });
});

it("updates an empty table in an older local file, and leaves one with rows alone", async () => {
  const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
  for (const rows of [0, 1]) {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "surgam-old-")), "api.sqlite");
    const old = new DatabaseSync(file);
    old.exec("CREATE TABLE risk_profiles (id INTEGER PRIMARY KEY, investor_id INTEGER, score INTEGER)");
    if (rows) old.exec("INSERT INTO risk_profiles VALUES (1, 1, 50)");
    old.close();
    const { close } = openDb(`sqlite:${file}`);
    await close();
    const after = new DatabaseSync(file);
    const columns = after.prepare("PRAGMA table_info(risk_profiles)").all().map((c: { name: string }) => c.name);
    expect(columns.includes("capacity_score")).toBe(rows === 0);
    expect(after.prepare("SELECT count(*) n FROM risk_profiles").get().n).toBe(rows);
    after.close();
    fs.rmSync(path.dirname(file), { recursive: true });
  }
});
