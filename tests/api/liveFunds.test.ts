import zlib from "node:zlib";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { benchmarkIndexValues, shelfReviews } from "../../drizzle/schema";
import type { NavPoint, Scheme } from "../../shared/mf/types";
import { blend, consistency, downsideCapture, infoRatio, monthBefore, monthEnds, monthlyReturns, sortino } from "../../server/api/navMeasures";
import { parseSheet } from "../../server/api/fundScore";
import { liveFunds, mainPlans } from "../../server/api/liveFunds";
import { activateScoringRules, copyScoringRules } from "../../server/api/scoringRules";
import { FIRST_SCORING_VERSION } from "../../server/api/scoringRulesV1";
import { approvedShelf, approveShelf, draftShelf, importFacts, refreshLiveDraft } from "../../server/api/shelf";
import { fundKey, fundSize, parseAum, parseTer, readXlsx } from "../../server/mf/amfiFacts";
import { loadSampleFacts, removeSampleFacts, sampleFacts } from "../../server/mock/fundFacts";
import { startApi, type Harness } from "./harness";

const V1 = { ...FIRST_SCORING_VERSION, status: "ACTIVE" as const };

// A small live market: what AMFI and the history service would answer.
const live = vi.hoisted(() => ({ schemes: [] as Scheme[], navs: new Map<string, NavPoint[]>(), ters: new Map<string, { ter: number; date: string }>(), aum: [] as any[], terDown: false }));
vi.mock("../../server/mf/amfi", () => ({
  allSchemes: async () => live.schemes,
  getScheme: async (code: string) => live.schemes.find((s) => s.code === code) ?? null,
  ensureLoaded: async () => {},
  dataStatus: () => ({ source: "amfi", schemes: live.schemes.length, lastRefreshed: null }),
}));
vi.mock("../../server/mf/history", () => ({ navHistory: async (code: string) => live.navs.get(code) ?? [] }));
vi.mock("../../server/mf/amfiFacts", async (load) => {
  const real = await load<typeof import("../../server/mf/amfiFacts")>();
  return {
    ...real,
    expenseRatios: async () => {
      if (live.terDown) throw new Error("AMFI responded 429");
      return live.ters;
    },
    averageAum: async () => ({ period: "July - September 2026", plans: real.parseAum(live.aum) }),
  };
});

const NOW = "2026-12-12T06:00:00Z";
const LAST = "2026-11";

/** Month-end NAVs up to last month. Each month returns `r(month number)`; 0 is the oldest. */
function navs(months: number, r: (i: number) => number): NavPoint[] {
  let nav = 10;
  const out = Array.from({ length: months }, (_, i) => ({ date: `${monthBefore(LAST, months - 1 - i)}-28`, nav: i ? (nav *= 1 + r(months - i)) : nav }));
  return [...out, { date: "2026-12-11", nav }];
}
const market = (i: number) => (i % 3 === 0 ? -0.02 : 0.02);

describe("AMFI's files", () => {
  const cell = (ref: string, text: string) => `<c r="${ref}" t="str"><v>${text}</v></c>`;
  function xlsx(xml: string): Buffer {
    const name = Buffer.from("xl/worksheets/sheet1.xml");
    const data = zlib.deflateRawSync(Buffer.from(xml));
    const local = Buffer.alloc(30);
    local.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt16LE(name.length, 28);
    const end = Buffer.alloc(22);
    end.write("PK\x05\x06", "latin1");
    end.writeUInt16LE(1, 10);
    end.writeUInt32LE(local.length + name.length + data.length, 16);
    return Buffer.concat([local, name, data, entry, name, end]);
  }

  it("reads the newest Regular plan expense ratio of each fund", () => {
    const head = ["NSDL Scheme Code", "Scheme Name", "TER Date", "Regular Plan - Total TER (%)", "Direct Plan - Total TER (%)"];
    const rows = [["x", "Alpha Large &amp; Mid Cap Fund", "46357", "1.8", "0.5"], ["x", "Alpha Large &amp; Mid Cap Fund", "46372", "1.75", "0.5"], ["x", "Direct Only Fund", "46372", "", "0.2"]];
    const xml = `<sheetData>${[head, ...rows].map((r, n) => `<row r="${n + 1}">${r.map((t, i) => (t ? cell("ABCDE"[i] + (n + 1), t) : `<c r="${"ABCDE"[i]}${n + 1}" s="1"/>`)).join("")}</row>`).join("")}</sheetData>`;
    const ters = parseTer(readXlsx(xlsx(xml)));
    expect([...ters]).toEqual([[fundKey("Alpha Large and Mid Cap Fund - Regular Plan - Growth"), { ter: 1.75, date: "2026-12-16" }]]);
    expect(() => readXlsx(Buffer.from("<html>429 Too Many Requests</html>"))).toThrow("did not send a spreadsheet");
    expect(() => parseTer([{ A: "Something else" }])).toThrow("changed the columns");
  });

  it("adds up the plans of a fund, also when it was renamed after the list was made", () => {
    const plan = (AMFI_Code: number, SchemeNAVName: string, lakh: number) => ({ AMFI_Code, SchemeNAVName, AverageAumForTheMonth: { excluding: lakh, fundOfFunds: 100 } });
    const plans = parseAum([{ schemes: [plan(1, "Axis Floater Fund - Regular Plan - Growth", 900), plan(2, "Axis Floater Fund - Direct Plan - IDCW", 400), plan(3, "Axis Gilt Fund - Regular Plan - Growth", 5000)] }]);
    expect(fundSize(plans.get("1"), fundKey("Axis Floating Interest Rates Fund"))).toBe(15);
    expect(fundSize(plans.get("3"), fundKey("Axis Gilt Fund"))).toBe(51);
    expect(fundSize(undefined, "new")).toBeNull();
  });

  it("picks one Regular Growth plan for each fund, whatever the NAV file leaves out", () => {
    const scheme = (code: string, name: string): Scheme => ({ code, name, amc: "A", category: "Equity", subCategory: "Large Cap Fund", nav: 1, navDate: "2026-12-11" });
    const plans = new Map(Object.entries({ "1": ["Alpha Large Cap Fund - DIRECT - IDCW", 9], "2": ["Alpha Large Cap Fund - Growth", 5], "3": ["Alpha Large Cap Fund - Plan B - Growth option", 1], "4": ["Alpha Large Cap Direct Plan Growth", 99] }).map(([code, [name, crore]]) => [code, { name: name as string, crore: crore as number, siblings: [] }]));
    const list = [...["1", "3", "2", "4"].map((c) => scheme(c, "Alpha Large Cap Fund")), scheme("5", "New Large Cap Fund - Regular Plan - Growth"), scheme("6", "New Large Cap Fund - Regular Plan - Payout of Income Distribution cum capital withdrawal")];
    expect([...mainPlans(list, plans).values()].map((s) => s.code)).toEqual(["2", "5"]);
  });
});

describe("measures from NAV history", () => {
  const returns = (r: (i: number) => number) => monthlyReturns(monthEnds(navs(37, r)), LAST)!;

  it("uses the last NAV of each month, and nothing when a month is missing", () => {
    const series = [{ date: "2026-10-30", nav: 10 }, { date: "2026-11-02", nav: 11 }, { date: "2026-11-30", nav: 12 }];
    expect([...monthEnds(series)]).toEqual([["2026-10", 10], ["2026-11", 12]]);
    expect(monthlyReturns(monthEnds(navs(36, market)), LAST)).toBeNull();
    expect(monthlyReturns(monthEnds(navs(60, market).filter((p) => !p.date.startsWith("2025-05"))), LAST)).toBeNull();
    expect(returns(market)).toHaveLength(36);
  });

  it("works out downside capture, Sortino and information ratio", () => {
    const index = returns(market);
    expect(downsideCapture(index, index)).toBeCloseTo(100);
    expect(downsideCapture(returns((i) => market(i) / 2), index)).toBeCloseTo(50);
    expect(downsideCapture(index, returns(() => 0.01))).toBeNull(); // the benchmark never fell
    expect(infoRatio(index, index)).toBeNull(); // no tracking error
    // 12 months of -2% and 24 of +2%: mean 0.667%, downside deviation sqrt(0.0004 / 3).
    expect(sortino(index, index.map(() => 0))).toBeCloseTo((0.02 / 3 / Math.sqrt(0.0004 / 3)) * Math.sqrt(12));
    // Ahead by 0% and 1% in turn: mean 0.5%, sample deviation 0.5% * sqrt(36 / 35).
    expect(infoRatio(index.map((r, i) => r + (i % 2) / 100), index)).toBeCloseTo(Math.sqrt(35 / 36) * Math.sqrt(12));
    expect(blend([{ weight: 0.5, returns: [0.02] }, { weight: 0.5, returns: [0.04] }])[0]).toBeCloseTo(0.03);
  });

  it("counts the 3 and 5-year periods that beat the category's median", () => {
    const fund = (months: number, r: number) => monthEnds(navs(months, () => r));
    expect(consistency([fund(100, 0.02), fund(100, 0.01), fund(100, 0.005), fund(40, 0.03)], LAST)).toEqual([100, expect.any(Number), 0, null]);
    expect(consistency([fund(100, 0.01)], LAST)).toEqual([null]); // nobody to compare with
  });
});

describe("a live run", () => {
  let h: Harness;
  beforeAll(async () => {
    h = await startApi(NOW);
  });
  afterAll(() => h.close());
  beforeEach(() => {
    const funds: [string, string, number][] = [["1", "Alpha", 0.004], ["2", "Beta", 0.002], ["3", "Gamma", 0.001], ["4", "Delta", -0.001], ["5", "Epsilon", -0.002]];
    live.schemes = funds.map(([code, name]) => ({ code, name: `${name} Large Cap Fund - Regular Plan - Growth`, amc: name, category: "Equity", subCategory: "Large Cap Fund", nav: 1, navDate: "2026-12-11" }));
    live.schemes.push({ ...live.schemes[0], code: "90", name: "Alpha Pharma Fund - Regular Plan - Growth", subCategory: "Sectoral/ Thematic" }, { ...live.schemes[0], code: "91", name: "Old Large Cap Fund - Regular Plan - Growth", navDate: "2024-01-01" });
    live.navs = new Map(funds.map(([code, , extra]) => [code, navs(100, (i) => market(i) + extra * (i % 2 ? 2 : 0.5))]));
    for (const code of ["147666", "147625", "147622", "147623"]) live.navs.set(code, navs(80, market));
    live.navs.set("119833", navs(80, () => 0.004));
    live.ters = new Map(funds.map(([, name], i) => [fundKey(`${name} Large Cap Fund`), { ter: 1 + i / 10, date: "2026-12-11" }]));
    live.aum = funds.map(([code, name]) => ({ schemes: [{ AMFI_Code: Number(code), SchemeNAVName: `${name} Large Cap Fund - Regular - Growth`, AverageAumForTheMonth: { a: 100_000 } }] }));
    live.terDown = false;
  });

  it("scores every fund of a category and says what it still has no data for", async () => {
    const { funds, sourceName } = await liveFunds(h.deps, V1);
    expect(funds.map((f) => f.name)).toEqual(["Alpha", "Beta", "Gamma", "Delta", "Epsilon"].map((n) => `${n} Large Cap Fund`));
    expect(funds[0]).toMatchObject({ amfiCode: "1", ter: 1, aum: 1000, consistency: 100, managerTenure: null, top10Weight: null });
    expect(funds[0].infoRatio!).toBeGreaterThan(0);
    expect(funds[4].downsideCapture!).toBeGreaterThan(100);
    expect(sourceName).toBe("Live data: NAV history to 2026-11; TER to 2026-12-11; average AUM July - September 2026; index funds in place of the benchmarks");
    const { scored } = await draftShelf(h.deps, funds, sourceName);
    expect(scored[0].score!).toBeGreaterThan(90);
    expect(scored[0]).toMatchObject({ onShelf: false, failures: ["manager tenure missing", "top-10 weight missing"] });
  });

  it("fills the shelf once the other facts are loaded, and drops facts that are too old", async () => {
    const sheet = parseSheet(`Fund name,SEBI category,AMFI code,Mgr tenure,Top-10 weight,TER\n${["Alpha", "Beta", "Gamma", "Delta", "Epsilon"].map((n, i) => `${n},Large Cap,${i + 1},${6 - i},${50 + i},9`).join("\n")}`);
    await expect(importFacts(h.deps, sheet, "facts.csv", "2027-01-01")).rejects.toThrow("not in the future");
    await expect(importFacts(h.deps, [{ ...sheet[0], amfiCode: null }], "facts.csv", "2026-11-30")).rejects.toThrow("need an AMFI code: Alpha");
    expect(await importFacts(h.deps, sheet, "facts.csv", "2026-08-01")).toBe(5);
    expect((await liveFunds(h.deps, V1)).funds[0].managerTenure).toBeNull();

    await importFacts(h.deps, sheet, "facts.csv", "2026-11-30");
    const { funds, sourceName } = await liveFunds(h.deps, V1);
    expect(funds[0]).toMatchObject({ managerTenure: 6, top10Weight: 50, ter: 1 }); // TER stays the live one
    const { reviewId, scored } = await draftShelf(h.deps, funds, sourceName);
    expect(scored.filter((f) => f.onShelf).map((f) => f.name)).toEqual(["Alpha Large Cap Fund", "Beta Large Cap Fund", "Gamma Large Cap Fund"]);
    await approveShelf(h.deps, reviewId, "Test Lead");
    expect((await approvedShelf(h.deps)).map((f) => f.amfiCode)).toEqual(["1", "2", "3"]);
  });

  it("uses official index values once there are enough of them", async () => {
    const codes = ["NIFTY_100_TRI", "NIFTY_500_TRI", "NIFTY_MIDCAP_150_TRI", "NIFTY_SMALLCAP_250_TRI"];
    const index = navs(37, (i) => market(i) * 2);
    await h.deps.db.insert(benchmarkIndexValues).values(codes.flatMap((benchmarkCode) => index.map((p) => ({ benchmarkCode, valueOn: p.date, closeValue: p.nav.toFixed(4) }))));
    const { funds, sourceName } = await liveFunds(h.deps, V1);
    expect(sourceName).not.toContain("in place of");
    expect(funds[2].downsideCapture!).toBeCloseTo(47, 0); // about half, as this index falls twice as much
    await h.deps.db.delete(benchmarkIndexValues);
  });

  it("makes no draft from half the data", async () => {
    const count = async () => (await h.deps.db.select().from(shelfReviews)).length;
    const before = await count();
    h.setNow("2026-12-20T06:00:00Z"); // a week after the drafts above
    live.terDown = true;
    await expect(refreshLiveDraft(h.deps)).rejects.toThrow("429");
    live.terDown = false;
    const history = live.navs.get("1")!;
    live.navs.delete("1");
    await expect(refreshLiveDraft(h.deps)).rejects.toThrow("gave nothing for 1 of 5 funds");
    live.navs.set("1", history);
    const ter = live.ters.get(fundKey("Beta Large Cap Fund"))!;
    live.ters.delete(fundKey("Beta Large Cap Fund"));
    await expect(refreshLiveDraft(h.deps)).rejects.toThrow("do not match");
    live.ters.set(fundKey("Beta Large Cap Fund"), ter);
    expect(await count()).toBe(before);

    await refreshLiveDraft(h.deps);
    await refreshLiveDraft(h.deps); // not again within a week
    expect(await count()).toBe(before + 1);
    // ...unless new scoring rules have been put in use since.
    await activateScoringRules(h.deps.db, await copyScoringRules(h.deps.db), "Asha Rao", h.deps.now());
    await refreshLiveDraft(h.deps);
    expect(await count()).toBe(before + 2);
    h.setNow(NOW);
  });

  it("can fill the facts with made-up numbers on a local database, and says so", async () => {
    await expect(loadSampleFacts(h.deps, "postgres://db.example/api")).rejects.toThrow("local development database only");
    expect(await loadSampleFacts(h.deps, "pglite:memory")).toBe(5);
    const { funds, sourceName } = await liveFunds(h.deps, V1);
    expect(sourceName).toContain("MADE-UP SAMPLE facts for 5 funds, not for real advice");
    for (const f of funds) expect(f).toMatchObject({ managerTenure: expect.any(Number), top10Weight: expect.any(Number), creditQuality: null, durationGap: null });
    const { scored } = await draftShelf(h.deps, funds, sourceName);
    expect(scored.some((f) => f.onShelf)).toBe(true);

    expect(await removeSampleFacts(h.deps, "pglite:memory")).toBe(5);
    expect((await liveFunds(h.deps, V1)).sourceName).not.toContain("SAMPLE");
  });
});

describe("made-up fund facts", () => {
  const model = (c: string) => ({ "Large Cap Fund": "EQUITY", "Credit Risk Fund": "DEBT", "Gilt Fund": "DEBT" } as const)[c];
  const funds = ["Large Cap Fund", "Credit Risk Fund", "Gilt Fund", "Sectoral/ Thematic"].flatMap((category) =>
    Array.from({ length: 40 }, (_, i) => ({ name: `${category} ${i}`, category, amfiCode: String(100000 + i * 7 + category.length) })),
  );

  it("look like real funds of each category, and stay the same from run to run", () => {
    const facts = sampleFacts(funds, model);
    expect(facts).toEqual(sampleFacts(funds, model));
    expect(facts).toHaveLength(120); // nothing for a category that is not scored
    const of = (category: string) => facts.filter((f) => f.category === category);
    for (const f of of("Large Cap Fund")) expect(f).toMatchObject({ creditQuality: null, durationGap: null });
    for (const f of of("Credit Risk Fund")) expect(f.creditQuality!).toBeLessThanOrEqual(50);
    for (const f of of("Gilt Fund")) expect(f.creditQuality).toBe(100);
    const tenures = facts.map((f) => f.managerTenure!);
    expect(tenures.some((t) => t < 2) && tenures.some((t) => t >= 2)).toBe(true);
  });
});
