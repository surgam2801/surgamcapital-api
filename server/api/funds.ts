import { and, asc, desc, eq, gte, inArray, isNull, lte, or } from "drizzle-orm";
import { Router, type Request } from "express";
import { z } from "zod";
import { amcs, benchmarkIndexValues, schemeBenchmarks, schemeCategories, schemeCommissionRates, schemeRecommendations, schemeReturns, schemes, watchlistItems } from "../../drizzle/schema";
import type { NavPoint, Scheme } from "../../shared/mf/types";
import { allSchemes, dataStatus, getScheme } from "../mf/amfi";
import { navHistory } from "../mf/history";
import { me, requireAuth } from "./auth";
import { istDate, isRealDate } from "./dates";
import type { Conn } from "./db";
import type { Deps } from "./deps";
import * as fund from "./fundData";
import { handle, invalid, notFound, pageOf, pageQuery, parse } from "./http";

type SchemeRow = typeof schemes.$inferSelect;
const num = (v: string | null | undefined) => (v === null || v === undefined ? null : Number(v));
const SOURCE = { amfi: "AMFI", sample: "Sample data" };
const source = () => SOURCE[dataStatus().source];
const isSample = (s: Scheme) => s.code.startsWith("S");

// ---------------------------------------------------------------------------
// Scheme rows. The AMFI list lives in memory; a database row is created the first time a fund is
// saved, ordered or given extra details, so other tables can point to it.
// ---------------------------------------------------------------------------

const CATEGORY = { Equity: "EQUITY", Debt: "DEBT", Hybrid: "HYBRID", Solution: "SOLUTION", "Index & ETF": "OTHER", Other: "OTHER" } as const;

/** The category in the database, added when a fund is the first of its kind. */
async function categoryIdOf(db: Conn, s: Scheme): Promise<number> {
  const assetClass = CATEGORY[s.category];
  const name = s.subCategory.slice(0, 200);
  const find = async () => (await db.select({ id: schemeCategories.id }).from(schemeCategories).where(and(eq(schemeCategories.assetClass, assetClass), eq(schemeCategories.name, name))).orderBy(schemeCategories.id).limit(1))[0];
  const existing = await find();
  if (existing) return existing.id;
  const code = `${assetClass}_${name}`.toUpperCase().replace(/['’]/g, "").replace(/[^A-Z0-9]+/g, "_").replace(/_$/, "").slice(0, 80);
  await db.insert(schemeCategories).values({ code, name, assetClass }).onConflictDoNothing();
  const [row] = await db.select({ id: schemeCategories.id }).from(schemeCategories).where(eq(schemeCategories.code, code));
  return row.id;
}

export async function schemeRow(db: Conn, code: string): Promise<SchemeRow> {
  const find = async () => (await db.select().from(schemes).where(eq(schemes.amfiCode, code)))[0];
  const existing = await find();
  if (existing) return existing;
  const s = await getScheme(code);
  if (!s) throw notFound("That fund");
  const amcCode = fund.codeOf(s.amc).slice(0, 32);
  await db.insert(amcs).values({ amcCode, name: s.amc }).onConflictDoNothing();
  const [amc] = await db.select({ id: amcs.id }).from(amcs).where(eq(amcs.amcCode, amcCode));
  await db.insert(schemes).values({
    amcId: amc.id,
    amfiCode: s.code,
    isin: s.isin ?? null,
    schemeName: s.name.slice(0, 300),
    categoryId: await categoryIdOf(db, s),
    subCategory: s.subCategory.slice(0, 100),
    planType: "REGULAR",
    optionType: "GROWTH",
    purchaseAllowed: true,
    sipAllowed: true,
  }).onConflictDoNothing();
  const row = await find();
  if (!row) throw new Error(`Scheme ${code} could not be saved`);
  return row;
}

type Extras = { row?: SchemeRow; note?: string | null; corePick?: boolean; trailPct?: number | null; benchmark?: string };

/** The whole firm's recommendations that hold today. */
const inForce = (today: string) =>
  and(isNull(schemeRecommendations.partnerId), lte(schemeRecommendations.validFrom, today), or(isNull(schemeRecommendations.validTo), gte(schemeRecommendations.validTo, today)));

/** Details AMFI does not publish: expense ratio, riskometer, minimums, advisor note, commission. */
async function extrasFor(deps: Deps, codes: string[]): Promise<Map<string, Extras>> {
  const out = new Map<string, Extras>();
  if (!codes.length) return out;
  const rows = await deps.db.select().from(schemes).where(inArray(schemes.amfiCode, codes));
  if (!rows.length) return out;
  const today = istDate(deps.now());
  const ids = rows.map((r) => r.id);
  const recs = await deps.db
    .select()
    .from(schemeRecommendations)
    .where(and(inArray(schemeRecommendations.schemeId, ids), inForce(today)));
  const rates = await deps.db
    .select()
    .from(schemeCommissionRates)
    .where(and(inArray(schemeCommissionRates.schemeId, ids), lte(schemeCommissionRates.effectiveFrom, today), or(isNull(schemeCommissionRates.effectiveTo), gte(schemeCommissionRates.effectiveTo, today))))
    .orderBy(asc(schemeCommissionRates.effectiveFrom));
  const benchmarks = await deps.db.select().from(schemeBenchmarks).where(inArray(schemeBenchmarks.schemeId, ids)).orderBy(asc(schemeBenchmarks.id));
  for (const row of rows) {
    const rec = recs.find((r) => r.schemeId === row.id);
    const rate = rates.filter((r) => r.schemeId === row.id).at(-1);
    out.set(row.amfiCode, { row, note: rec?.note, corePick: rec?.isCorePick, trailPct: num(rate?.trailPct), benchmark: benchmarks.find((b) => b.schemeId === row.id)?.name });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Cards
// ---------------------------------------------------------------------------

/** One column per period, for reports that read the database directly. */
const RETURN_COLUMN: Record<string, "return1M" | "return3M" | "return6M" | "return1Y" | "return3Y" | "return5Y" | "return10Y" | "returnSinceInception"> = {
  "1M": "return1M", "3M": "return3M", "6M": "return6M", "1Y": "return1Y", "3Y": "return3Y", "5Y": "return5Y", "10Y": "return10Y", SINCE_INCEPTION: "returnSinceInception",
};

/** Keeps one row per fund, with its newest returns. `metrics` is null when no history was found. */
async function storeReturns(deps: Deps, code: string, navDate: string, metrics: fund.Metric[] | null): Promise<void> {
  const { id: schemeId } = await schemeRow(deps.db, code);
  const periods = Object.fromEntries((metrics ?? []).filter((m) => RETURN_COLUMN[m.period]).map((m) => [RETURN_COLUMN[m.period], m.value === null || Math.abs(m.value) >= 1000 ? null : m.value.toFixed(5)]));
  const [old] = await deps.db.select({ id: schemeReturns.id, navDate: schemeReturns.navDate, metrics: schemeReturns.metricsJson }).from(schemeReturns).where(eq(schemeReturns.schemeId, schemeId)).orderBy(desc(schemeReturns.navDate)).limit(1);
  const updatedAt = deps.now();
  if (old) {
    // Nothing came back: keep the returns we already have, and try again later.
    const set = metrics ? { ...periods, metricsJson: metrics, navDate: old.metrics && old.navDate > navDate ? old.navDate : navDate } : {};
    await deps.db.update(schemeReturns).set({ ...set, updatedAt }).where(eq(schemeReturns.id, old.id));
    return;
  }
  const row = { ...periods, metricsJson: metrics, updatedAt };
  await deps.db.insert(schemeReturns).values({ schemeId, navDate, ...row }).onConflictDoUpdate({ target: [schemeReturns.schemeId, schemeReturns.navDate], set: row });
}

async function saveReturns(deps: Deps, code: string, series: NavPoint[]): Promise<fund.Metric[]> {
  const metrics = fund.performance(series, source());
  await storeReturns(deps, code, series.at(-1)!.date, metrics);
  return metrics;
}

/** The stored returns of each fund, newest last. */
const storedReturns = (deps: Deps, codes?: string[]) =>
  deps.db
    .select({ code: schemes.amfiCode, navDate: schemeReturns.navDate, metrics: schemeReturns.metricsJson, at: schemeReturns.updatedAt })
    .from(schemeReturns)
    .innerJoin(schemes, eq(schemes.id, schemeReturns.schemeId))
    .where(codes ? inArray(schemes.amfiCode, codes) : undefined)
    .orderBy(asc(schemeReturns.navDate));

/**
 * Stored returns for a list of funds. A fund without any gets a short wait; if its history is late
 * the card shows no returns, and the background job fills them in.
 */
async function returnsOf(deps: Deps, codes: string[], waitMs = 1500): Promise<Map<string, fund.Metric[]>> {
  const out = new Map<string, fund.Metric[]>();
  if (!codes.length) return out;
  for (const r of await storedReturns(deps, codes)) if (r.metrics) out.set(r.code, r.metrics as fund.Metric[]);
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<null>((r) => (timer = setTimeout(() => r(null), waitMs)));
  await Promise.all(
    codes.filter((c) => !out.has(c)).map(async (code) => {
      const series = await Promise.race([navHistory(code), late]);
      if (series?.length) out.set(code, await saveReturns(deps, code, series));
    }),
  );
  clearTimeout(timer);
  return out;
}

/** Works through funds whose returns are missing or older than the latest NAV, a few at a time. */
export async function refreshReturns(deps: Deps, batch = 20): Promise<void> {
  const known = new Map((await storedReturns(deps)).map((r) => [r.code, { navDate: r.metrics ? r.navDate : "", at: r.at }]));
  // The history service can lag a day behind AMFI, so a fund is tried at most once in 6 hours.
  const cutoff = deps.now().getTime() - 6 * 60 * 60 * 1000;
  const stale = (await allSchemes()).filter((s) => {
    const r = known.get(s.code);
    return !r || (r.navDate < s.navDate && r.at.getTime() < cutoff);
  });
  stale.sort((a, b) => Number(known.has(a.code)) - Number(known.has(b.code)));
  const queue = stale.slice(0, batch);
  let failures = 0;
  // Two at a time leaves room for people who are waiting for a screen.
  const worker = async () => {
    for (let s = queue.shift(); s; s = queue.shift()) {
      const series = await navHistory(s.code);
      if (series.length) {
        failures = 0;
        await saveReturns(deps, s.code, series);
        continue;
      }
      await storeReturns(deps, s.code, s.navDate, null);
      if (++failures >= 3) queue.length = 0; // the service is probably down
    }
  };
  await Promise.all([worker(), worker()]);
}

function card(s: Scheme, x: Extras | undefined, metrics: fund.Metric[]) {
  return {
    id: s.code,
    schemeCode: s.code,
    isin: s.isin ?? null,
    isinDivPayoutOrGrowth: s.isin ?? null,
    isinDivReinvestment: null,
    schemeName: s.name,
    amcName: s.amc,
    category: fund.categoryName(s),
    categoryCode: fund.categoryCode(s),
    assetClass: fund.assetClass(s),
    subCategory: s.subCategory,
    planType: "REGULAR",
    optionType: "GROWTH",
    riskometer: fund.riskLabel(x?.row?.riskometerLevel),
    schemeStatus: x?.row && (!x.row.active || !x.row.purchaseAllowed) ? "CLOSED_FOR_PURCHASE" : "ACTIVE",
    latestNav: s.nav,
    latestNavDate: s.navDate,
    expenseRatio: num(x?.row?.expenseRatio),
    oneYearReturn: metrics.find((m) => m.period === "1Y") ?? null,
    minimumSip: num(x?.row?.minSipAmount),
    performance: metrics,
    corePick: x?.corePick ?? false,
    mockData: isSample(s),
    dataSource: source(),
  };
}

async function cards(deps: Deps, list: Scheme[]) {
  const codes = list.map((s) => s.code);
  const extras = await extrasFor(deps, codes);
  const returns = await returnsOf(deps, codes);
  return list.map((s) => card(s, extras.get(s.code), returns.get(s.code) ?? fund.performance([], source())));
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

const searchQuery = pageQuery.extend({
  search: z.string().max(100).optional(),
  subCategory: z.string().max(40).optional(),
  riskLevel: z.string().max(30).optional(),
  planType: z.string().max(20).optional(),
  optionType: z.string().max(30).optional(),
  minExpenseRatio: z.coerce.number().min(0).optional(),
  maxExpenseRatio: z.coerce.number().min(0).optional(),
  sortBy: z.enum(["schemeName", "latestNavDate", "expenseRatio", "aum"]).default("schemeName"),
  sortDirection: z.string().transform((v) => v.toUpperCase()).pipe(z.enum(["ASC", "DESC"])).default("ASC"),
});

/** Read from the raw address: Express turns more than 20 repeats of a name into an object. */
function queryLists(req: Request) {
  const params = new URL(req.originalUrl, "http://localhost").searchParams;
  const all = (...names: string[]) => names.flatMap((n) => [...params.getAll(n), ...params.getAll(`${n}[]`)]).filter(Boolean);
  return { categories: all("category", "categories"), amcIds: all("amcId", "amcIds") };
}

async function search(deps: Deps, req: Request) {
  const q = parse(searchQuery, Object.fromEntries(new URL(req.originalUrl, "http://localhost").searchParams));
  const { categories, amcIds } = queryLists(req);
  // We list Regular Growth plans only. The other plans exist, but not here.
  if (q.planType && q.planType.toUpperCase() !== "REGULAR") return pageOf([], q.page, q.size, 0);
  if (q.optionType && q.optionType.toUpperCase() !== "GROWTH") return pageOf([], q.page, q.size, 0);

  const terms = (q.search ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const cats = new Set(categories);
  const houses = new Set(amcIds);
  let hits = (await allSchemes()).filter(
    (s) =>
      (!cats.size || cats.has(fund.categoryCode(s))) &&
      (!houses.size || houses.has(fund.codeOf(s.amc))) &&
      (!q.subCategory || fund.browseGroup(s) === q.subCategory || s.subCategory === q.subCategory) &&
      terms.every((t) => s.name.toLowerCase().includes(t) || s.amc.toLowerCase().includes(t) || s.code === t || s.isin?.toLowerCase() === t),
  );

  const byDetail = q.sortBy === "expenseRatio" || q.sortBy === "aum";
  const needsDetails = byDetail || q.riskLevel || q.minExpenseRatio !== undefined || q.maxExpenseRatio !== undefined;
  const details = new Map<string, { risk: string | null; expense: number | null; aum: number | null }>();
  if (needsDetails) {
    const rows = await deps.db.select({ code: schemes.amfiCode, risk: schemes.riskometerLevel, expense: schemes.expenseRatio, aum: schemes.aumCrore }).from(schemes);
    for (const r of rows) details.set(r.code, { risk: fund.riskLabel(r.risk), expense: num(r.expense), aum: num(r.aum) });
    hits = hits.filter((s) => {
      const d = details.get(s.code);
      if (q.riskLevel && d?.risk !== q.riskLevel.toUpperCase()) return false;
      if (q.minExpenseRatio !== undefined && !(d?.expense != null && d.expense >= q.minExpenseRatio)) return false;
      if (q.maxExpenseRatio !== undefined && !(d?.expense != null && d.expense <= q.maxExpenseRatio)) return false;
      return true;
    });
  }
  const dir = q.sortDirection === "ASC" ? 1 : -1;
  const value = (s: Scheme) => (q.sortBy === "aum" ? details.get(s.code)?.aum : details.get(s.code)?.expense) ?? null;
  hits.sort((a, b) => {
    const byName = a.name.localeCompare(b.name);
    if (q.sortBy === "schemeName") return dir * byName;
    if (q.sortBy === "latestNavDate") return dir * a.navDate.localeCompare(b.navDate) || byName;
    const [x, y] = [value(a), value(b)];
    if (x === null || y === null) return x === y ? byName : x === null ? 1 : -1; // unknown values go last
    return dir * (x - y) || byName;
  });
  const items = hits.slice(q.page * q.size, (q.page + 1) * q.size);
  return pageOf(await cards(deps, items), q.page, q.size, hits.length);
}

// ---------------------------------------------------------------------------
// Details, history, compare, featured
// ---------------------------------------------------------------------------

async function mustGet(code: string): Promise<Scheme> {
  const s = await getScheme(code);
  if (!s) throw notFound("That fund");
  return s;
}

async function details(deps: Deps, s: Scheme) {
  const x = (await extrasFor(deps, [s.code])).get(s.code);
  const series = await navHistory(s.code);
  const metrics = fund.performance(series, source());
  const row = x?.row;
  return {
    // The app copies only some top-level fields into the scheme, so the advisor's go inside it.
    scheme: { ...card(s, x, metrics), advisorNote: x?.note ?? null, advisorServiceShare: x?.trailPct != null ? `${x.trailPct}% a year` : null },
    schemeType: "Open ended",
    benchmarkName: x?.benchmark ?? null,
    inceptionDate: row?.inceptionDate ?? null,
    aum: num(row?.aumCrore),
    exitLoad: row?.exitLoad ?? null,
    minimumLumpsum: num(row?.minLumpsumAmount),
    minimumSip: num(row?.minSipAmount),
    investmentObjective: row?.investmentObjective ?? null,
    description: null,
    fundManager: row?.fundManager ?? null,
    sourceUpdatedAt: row?.detailsUpdatedAt?.toISOString() ?? null,
    performance: metrics,
  };
}

async function history(deps: Deps, req: Request) {
  const s = await mustGet(String(req.params.id));
  const q = parse(z.object({ fromDate: z.string().optional(), toDate: z.string().optional(), interval: z.enum(["DAILY", "WEEKLY", "MONTHLY"]).default("DAILY") }), req.query);
  for (const d of [q.fromDate, q.toDate]) if (d && !isRealDate(d)) throw invalid("Dates must look like 2026-01-31.");
  const within = (p: NavPoint) => (!q.fromDate || p.date >= q.fromDate) && (!q.toDate || p.date <= q.toDate);
  const points = fund.thin((await navHistory(s.code)).filter(within), q.interval);

  const [row] = await deps.db.select({ benchmark: schemeBenchmarks.code }).from(schemeBenchmarks).innerJoin(schemes, eq(schemes.id, schemeBenchmarks.schemeId)).where(eq(schemes.amfiCode, s.code)).orderBy(asc(schemeBenchmarks.id)).limit(1);
  let benchmarkPoints: NavPoint[] = [];
  if (row?.benchmark && points.length) {
    const values = await deps.db
      .select({ date: benchmarkIndexValues.valueOn, nav: benchmarkIndexValues.closeValue })
      .from(benchmarkIndexValues)
      .where(and(eq(benchmarkIndexValues.benchmarkCode, row.benchmark), gte(benchmarkIndexValues.valueOn, points[0].date), lte(benchmarkIndexValues.valueOn, points.at(-1)!.date)))
      .orderBy(asc(benchmarkIndexValues.valueOn));
    // Start the index at the fund's first NAV, so the two lines can be compared.
    const base = Number(values[0]?.nav);
    benchmarkPoints = fund.thin(values.map((v) => ({ date: v.date, nav: Math.round((Number(v.nav) / base) * points[0].nav * 10_000) / 10_000 })), q.interval);
  }
  return { points, benchmarkPoints, mockData: isSample(s), dataSource: isSample(s) ? SOURCE.sample : "AMFI, through api.mfapi.in", navDate: points.at(-1)?.date ?? null, importedAt: dataStatus().lastRefreshed };
}

async function compare(deps: Deps, req: Request) {
  const { schemeIds } = parse(z.object({ schemeIds: z.array(z.string().max(32)).min(1, "Choose at least one fund.").max(4, "Compare up to four funds.") }), req.body);
  const list = await Promise.all([...new Set(schemeIds)].map(mustGet));
  const comparisonWarnings: string[] = [];
  if (new Set(list.map(fund.categoryCode)).size > 1) comparisonWarnings.push("These funds are in different categories, so their risk and returns are not directly comparable.");
  if (new Set(list.map((s) => s.navDate)).size > 1) comparisonWarnings.push("The latest NAV dates are different.");
  return { schemes: await Promise.all(list.map((s) => details(deps, s))), comparisonWarnings, disclaimer: "Past performance does not guarantee future returns. Mutual fund investments are subject to market risks." };
}

async function featured(deps: Deps) {
  const rows = await deps.db
    .select({ code: schemes.amfiCode })
    .from(schemeRecommendations)
    .innerJoin(schemes, eq(schemes.id, schemeRecommendations.schemeId))
    .where(inForce(istDate(deps.now())))
    .orderBy(asc(schemeRecommendations.sortOrder), asc(schemeRecommendations.id))
    .limit(20);
  const list = await Promise.all([...new Set(rows.map((r) => r.code))].map((c) => getScheme(c)));
  return { items: await cards(deps, list.filter((s) => s !== null)) };
}

async function filterOptions() {
  const cats = new Map<string, { code: string; name: string; assetClass: string }>();
  const houses = new Map<string, { code: string; name: string }>();
  for (const s of await allSchemes()) {
    const name = fund.categoryName(s);
    const code = fund.codeOf(name);
    if (!cats.has(code)) cats.set(code, { code, name, assetClass: fund.schemeClass(name) });
    const amc = fund.codeOf(s.amc);
    if (!houses.has(amc)) houses.set(amc, { code: amc, name: s.amc });
  }
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
  return { categories: [...cats.values()].sort(byName), amcs: [...houses.values()].sort(byName) };
}

export function fundsRouter(deps: Deps): Router {
  const r = Router();
  r.get("/categories", handle(async () => (await filterOptions()).categories));
  r.get("/amcs", handle(async () => (await filterOptions()).amcs));
  r.get("/featured", handle(() => featured(deps)));
  r.get("/schemes", handle((req) => search(deps, req)));
  r.post("/schemes/compare", handle((req) => compare(deps, req)));
  r.get("/schemes/:id", handle(async (req) => details(deps, await mustGet(String(req.params.id)))));
  r.get("/schemes/:id/nav-history", handle((req) => history(deps, req)));
  r.get("/schemes/:id/performance", handle(async (req) => {
    const s = await mustGet(String(req.params.id));
    return { metrics: fund.performance(await navHistory(s.code), source()) };
  }));
  return r;
}

export function watchlistRouter(deps: Deps): Router {
  const r = Router();
  r.use(requireAuth(deps));
  r.get("/", handle(async (req) => {
    const rows = await deps.db
      .select({ code: schemes.amfiCode })
      .from(watchlistItems)
      .innerJoin(schemes, eq(schemes.id, watchlistItems.schemeId))
      .where(eq(watchlistItems.userId, me(req).userId))
      .orderBy(desc(watchlistItems.id))
      .limit(200);
    const list = await Promise.all(rows.map((w) => getScheme(w.code)));
    return { items: await cards(deps, list.filter((s) => s !== null)) };
  }));
  r.post("/:schemeId", handle(async (req) => {
    const row = await schemeRow(deps.db, String(req.params.schemeId));
    await deps.db.insert(watchlistItems).values({ userId: me(req).userId, schemeId: row.id }).onConflictDoNothing();
    return { saved: true };
  }));
  r.delete("/:schemeId", handle(async (req) => {
    const [row] = await deps.db.select({ id: schemes.id }).from(schemes).where(eq(schemes.amfiCode, String(req.params.schemeId)));
    if (row) await deps.db.delete(watchlistItems).where(and(eq(watchlistItems.userId, me(req).userId), eq(watchlistItems.schemeId, row.id)));
    return { saved: false };
  }));
  return r;
}
