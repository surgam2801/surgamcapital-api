import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { eq, and } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { riskProfiles, riskQuestionnaires, riskQuestions, riskTierBands } from "../../drizzle/schema";
import { openDb } from "../../server/api/db";
import { FIRST_VERSION } from "../../server/api/riskQuestionnaireV1";
import { activateVersion, activeRules, assess, copyVersion, deleteDraft, loadRules, modelPortfolio, problems, tierFor, type Answers, type Rules } from "../../server/api/riskRules";
import { signUp, startApi, type Harness } from "./harness";

const V1: Rules = { ...FIRST_VERSION, status: "ACTIVE" };
// The sample client in the risk-profile sheet: capacity 15, tolerance 9.
const SAMPLE: Answers = { age: 1, incomeStability: 4, dependants: 3, emergencyFund: 1, emiShare: 4, netWorthShare: 2, experience: 1, marketFall: 3, tradeOff: 2, lossPeriod: 1, objective: 1, swings: 1 };
const all = (n: number): Answers => Object.fromEntries(Object.keys(SAMPLE).map((k) => [k, n]));
const PATH = "/investors/me/risk-profile";

describe("scoring with the first version", () => {
  it("matches the sample client, and lets the lower total decide", () => {
    expect(assess(V1, SAMPLE)).toEqual({ capacityScore: 15, toleranceScore: 9, score: 9, tier: "CONSERVATIVE" });
    expect(modelPortfolio(V1, "CONSERVATIVE", 5)).toBe("RETIREE");
    // The other way round: willing to take risk, but unable to afford it.
    const eager = { ...all(4), age: 1, incomeStability: 1, dependants: 1, emergencyFund: 1, emiShare: 1, netWorthShare: 1 };
    expect(assess(V1, eager)).toMatchObject({ capacityScore: 6, toleranceScore: 24, tier: "CONSERVATIVE" });
  });

  it("puts every total in a band", () => {
    expect([6, 10, 11, 15, 16, 19, 20, 24].map((n) => tierFor(V1, n))).toEqual(["CONSERVATIVE", "CONSERVATIVE", "MODERATE", "MODERATE", "MODERATELY_AGGRESSIVE", "MODERATELY_AGGRESSIVE", "AGGRESSIVE", "AGGRESSIVE"]);
  });

  it("maps tier and years left to a model portfolio", () => {
    const row = (tier: Parameters<typeof modelPortfolio>[1]) => [0, 2, 3, 4, 5, 6, 7, 30].map((y) => modelPortfolio(V1, tier, y));
    expect(row("CONSERVATIVE")).toEqual(["SHORT_TERM_GOAL", "SHORT_TERM_GOAL", "RETIREE", "RETIREE", "RETIREE", "RETIREE", "RETIREE", "RETIREE"]);
    expect(row("MODERATE")).toEqual(["SHORT_TERM_GOAL", "SHORT_TERM_GOAL", "RETIREE", "RETIREE", "GROWTH_LITE", "GROWTH_LITE", "GROWTH", "GROWTH"]);
    expect(row("MODERATELY_AGGRESSIVE")).toEqual(row("MODERATE"));
    expect(row("AGGRESSIVE")).toEqual(["SHORT_TERM_GOAL", "SHORT_TERM_GOAL", "RETIREE", "RETIREE", "GROWTH", "GROWTH", "GROWTH", "GROWTH"]);
  });

  it("refuses missing, unknown and impossible answers", () => {
    const { age: _age, ...missing } = SAMPLE;
    for (const answers of [missing, { ...SAMPLE, age: 5 }, { ...SAMPLE, age: 0 }, { ...SAMPLE, extra: 1 }]) expect(() => assess(V1, answers)).toThrow();
  });
});

describe("checking a version before it is used", () => {
  const edit = (change: (r: Rules) => void) => {
    const r: Rules = structuredClone(V1);
    change(r);
    return problems(r);
  };

  it("passes the first version", () => expect(problems(V1)).toEqual([]));

  it("finds gaps and overlaps in the bands, and totals they miss", () => {
    expect(edit((r) => (r.bands[1].minScore = 12))).toEqual(["The MODERATE band must start right after the CONSERVATIVE band ends (11)."]);
    expect(edit((r) => (r.bands[3].maxScore = 23))).toEqual(["The bands must cover every possible total, 6 to 24."]);
    expect(edit((r) => r.bands.pop())).toEqual([expect.stringMatching(/exactly one band for each tier/)]);
    // A fifth answer worth 5 points raises the highest total, so the bands no longer reach it.
    expect(edit((r) => r.questions[0].options.push({ number: 5, points: 5, text: { en: "Under 25", hi: null, mr: null } }))).toEqual(["The bands must cover every possible total, 6 to 25."]);
  });

  it("finds gaps in the model portfolios", () => {
    expect(edit((r) => (r.portfolios[1].fromYears = 4))).toEqual([expect.stringMatching(/CONSERVATIVE: the row from 0 years must end/)]);
    expect(edit((r) => (r.portfolios[3].toYears = 40))).toEqual([expect.stringMatching(/CONSERVATIVE: only the last/)]);
    expect(edit((r) => (r.portfolios = r.portfolios.filter((p) => p.tier !== "AGGRESSIVE")))).toEqual(["AGGRESSIVE has no model portfolio."]);
  });

  it("finds broken questions", () => {
    expect(edit((r) => (r.questions[0].options = r.questions[0].options.slice(0, 1)))).toContain("Question age needs at least two answers.");
    expect(edit((r) => (r.questions[0].options[2].number = 4))).toContain("Question age: answers must be numbered 1, 2, 3... with no gap.");
    expect(edit((r) => (r.questions = r.questions.filter((q) => q.section === "CAPACITY")))).toEqual(["The TOLERANCE section has no questions."]);
    expect(edit((r) => (r.validMonths = 0))).toEqual(["valid_months must be 1 to 60."]);
  });
});

describe(PATH, () => {
  let h: Harness;
  beforeAll(async () => {
    h = await startApi();
  });
  afterAll(() => h.close());
  beforeEach(() => h.setNow("2026-12-12T06:00:00Z"));

  it("serves the questions in the investor's language, without the points", async () => {
    const { token } = await signUp(h);
    const en = (await h.call("GET", `${PATH}/questions`, { token })).body.data;
    expect(en).toMatchObject({ version: 1, validMonths: 12 });
    expect(en.sections.map((s: any) => [s.code, s.questions.length])).toEqual([["CAPACITY", 6], ["TOLERANCE", 6]]);
    expect(en.sections[0].questions[0]).toEqual({
      code: "age",
      text: "How old are you?",
      answers: [{ number: 1, text: "60 or older" }, { number: 2, text: "45–59" }, { number: 3, text: "35–44" }, { number: 4, text: "Under 35" }],
    });
    const hi = (await h.call("GET", `${PATH}/questions?lang=hi`, { token })).body.data;
    expect(hi.sections[0].questions[0].text).toBe("आपकी उम्र कितनी है?");
    // A missing translation falls back to English; an unknown language gets English.
    await h.deps.db.update(riskQuestions).set({ textMr: null }).where(eq(riskQuestions.code, "age"));
    expect((await h.call("GET", `${PATH}/questions?lang=mr`, { token })).body.data.sections[0].questions[0].text).toBe("How old are you?");
    expect((await h.call("GET", `${PATH}/questions?lang=xx`, { token })).body.data.sections[0].questions[0].text).toBe("How old are you?");
    expect((await h.call("GET", `${PATH}/questions`)).status).toBe(401);
  });

  it("is empty at first, then shows the newest profile and keeps the older ones", async () => {
    const { token } = await signUp(h);
    expect((await h.call("GET", PATH, { token })).body.data).toEqual({ profile: null });
    for (const [name, targetYear] of [["Trip", 2028], ["Car", 2031], ["Retirement", 2050]] as const) {
      await h.call("POST", "/goals", { token, body: { name, targetYear, targetAmount: 500_000 } });
    }
    const first = await h.call("POST", PATH, { token, body: { version: 1, answers: SAMPLE } });
    expect(first.status).toBe(201);
    expect(first.body.data.profile).toMatchObject({
      tier: "CONSERVATIVE",
      capacity: { score: 15, tier: "MODERATE" },
      tolerance: { score: 9, tier: "CONSERVATIVE" },
      version: 1,
      validUntil: "2027-12-12",
      expired: false,
    });
    await h.call("POST", PATH, { token, body: { version: 1, answers: all(4) } });
    const { profile } = (await h.call("GET", PATH, { token })).body.data;
    expect(profile.tier).toBe("AGGRESSIVE");
    expect(profile.goals.map((g: any) => [g.name, g.years, g.modelPortfolio])).toEqual([["Trip", 2, "SHORT_TERM_GOAL"], ["Car", 5, "GROWTH"], ["Retirement", 24, "GROWTH"]]);
    const [saved] = await h.deps.db.select().from(riskProfiles).where(eq(riskProfiles.tier, "AGGRESSIVE"));
    expect(saved.responsesJson).toEqual(all(4));
  });

  it("says when the profile has expired", async () => {
    const { token } = await signUp(h);
    await h.call("POST", PATH, { token, body: { version: 1, answers: all(2) } });
    // Moved by hand, because the access token would expire long before the profile.
    await h.deps.db.update(riskProfiles).set({ expiresAt: new Date("2026-12-12T05:59:00Z") });
    expect((await h.call("GET", PATH, { token })).body.data.profile.expired).toBe(true);
  });

  it("refuses missing, unknown and out-of-range answers, answers to old questions, and signed-out callers", async () => {
    const { token } = await signUp(h);
    const { age: _age, ...missing } = SAMPLE;
    for (const answers of [missing, { ...SAMPLE, age: 5 }, { ...SAMPLE, age: 0 }, { ...SAMPLE, age: 2.5 }, { ...SAMPLE, extra: 1 }]) {
      expect((await h.call("POST", PATH, { token, body: { version: 1, answers } })).body.error?.code).toBe("VALIDATION_ERROR");
    }
    expect((await h.call("POST", PATH, { token, body: { answers: SAMPLE } })).body.error?.code).toBe("VALIDATION_ERROR");
    const stale = await h.call("POST", PATH, { token, body: { version: 7, answers: SAMPLE } });
    expect([stale.status, stale.body.error?.code]).toEqual([409, "QUESTIONNAIRE_CHANGED"]);
    expect((await h.call("GET", PATH, { token })).body.data.profile).toBeNull();
    expect((await h.call("GET", PATH)).status).toBe(401);
  });

  it("shows nobody else's profile", async () => {
    const [a, b] = [await signUp(h), await signUp(h)];
    await h.call("POST", PATH, { token: a.token, body: { version: 1, answers: SAMPLE } });
    expect((await h.call("GET", PATH, { token: b.token })).body.data.profile).toBeNull();
  });
});

describe("a new version of the questionnaire", () => {
  let h: Harness;
  beforeAll(async () => {
    h = await startApi();
  });
  afterAll(() => h.close());
  beforeEach(() => h.setNow("2026-12-12T06:00:00Z"));

  it("changes new profiles only, after it is checked and activated", async () => {
    const { token } = await signUp(h);
    await h.call("POST", PATH, { token, body: { version: 1, answers: SAMPLE } }); // capacity 15: MODERATE under version 1
    const db = h.deps.db;

    const v2 = await copyVersion(db);
    expect(v2).toBe(2);
    expect((await h.call("GET", `${PATH}/questions`, { token })).body.data.version).toBe(1); // a draft is not in use
    // The advisory team edits the draft: new wording, a wider Conservative band, and 6 months.
    const [age] = await db.select().from(riskQuestions).where(and(eq(riskQuestions.version, 2), eq(riskQuestions.code, "age")));
    await db.update(riskQuestions).set({ textEn: "What is your age?" }).where(eq(riskQuestions.id, age.id));
    await db.update(riskQuestionnaires).set({ validMonths: 6 }).where(eq(riskQuestionnaires.version, 2));
    await db.update(riskTierBands).set({ maxScore: 15 }).where(and(eq(riskTierBands.version, 2), eq(riskTierBands.tier, "CONSERVATIVE")));
    expect(problems((await loadRules(db, 2))!)).toEqual(["The MODERATE band must start right after the CONSERVATIVE band ends (16)."]);
    await expect(activateVersion(db, 2, "Asha Rao", new Date())).rejects.toThrow(/cannot be activated/);
    const band = (tier: "MODERATE" | "MODERATELY_AGGRESSIVE" | "AGGRESSIVE", minScore: number, maxScore: number) =>
      db.update(riskTierBands).set({ minScore, maxScore }).where(and(eq(riskTierBands.version, 2), eq(riskTierBands.tier, tier)));
    await band("MODERATE", 16, 17);
    await band("MODERATELY_AGGRESSIVE", 18, 20);
    await band("AGGRESSIVE", 21, 24);
    expect(problems((await loadRules(db, 2))!)).toEqual([]);

    await expect(activateVersion(db, 2, "Asha", new Date())).rejects.toThrow(/full name/);
    await activateVersion(db, 2, "Asha Rao", new Date("2026-12-12T06:00:00Z"));
    await expect(activateVersion(db, 1, "Asha Rao", new Date())).rejects.toThrow(/only a draft/);
    await expect(deleteDraft(db, 1)).rejects.toThrow(/kept/);
    expect((await activeRules(db)).version).toBe(2);

    const questions = (await h.call("GET", `${PATH}/questions`, { token })).body.data;
    expect([questions.version, questions.validMonths, questions.sections[0].questions[0].text]).toEqual([2, 6, "What is your age?"]);
    // The saved profile is still explained by version 1's bands.
    expect((await h.call("GET", PATH, { token })).body.data.profile).toMatchObject({ version: 1, capacity: { score: 15, tier: "MODERATE" } });
    // Answers to the old questions are refused; answers to the new ones use the new rules.
    expect((await h.call("POST", PATH, { token, body: { version: 1, answers: SAMPLE } })).status).toBe(409);
    const fresh = (await h.call("POST", PATH, { token, body: { version: 2, answers: SAMPLE } })).body.data.profile;
    expect(fresh).toMatchObject({ version: 2, capacity: { score: 15, tier: "CONSERVATIVE" }, validUntil: "2027-06-12" });

    // Drafts can be thrown away; the copy carries every answer across.
    const v3 = await copyVersion(db, 1);
    expect((await loadRules(db, v3))!.questions.flatMap((q) => q.options)).toHaveLength(48);
    await deleteDraft(db, v3);
    expect(await loadRules(db, v3)).toBeNull();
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
