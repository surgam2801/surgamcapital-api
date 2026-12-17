// Collects the numbers for fund scoring from live sources, for every fund in each category:
//   track record, consistency, downside capture, Sortino, information ratio: NAV history
//   TER and AUM: AMFI (server/mf/amfiFacts.ts)
//   manager tenure, top-10 weight, credit quality, duration gap, style drift: the fund_facts table,
//   because nobody publishes them in a usable free form
// A number that is missing or too old stays empty. Scoring then keeps that fund off the shelf.
import { gte } from "drizzle-orm";
import { benchmarkIndexValues, fundFacts } from "../../drizzle/schema";
import type { Scheme } from "../../shared/mf/types";
import { allSchemes } from "../mf/amfi";
import { averageAum, expenseRatios, fundKey, fundName, fundSize, type Plan } from "../mf/amfiFacts";
import { navHistory } from "../mf/history";
import { addDays, daysBetween, istDate } from "./dates";
import type { Deps } from "./deps";
import { categoryKey, MEASURES, modelFor, type Fund, type Measure } from "./fundScore";
import { blend, consistency, downsideCapture, infoRatio, monthBefore, monthEnds, monthlyReturns, sortino, type MonthEnds } from "./navMeasures";

/** What a facts sheet may set. The rest comes from live sources. */
export const FACT_KEYS = ["managerTenure", "top10Weight", "creditQuality", "durationGap", "styleDrift"] as const;
export type Facts = Partial<Pick<Fund, (typeof FACT_KEYS)[number]>>;

const MAX_NAV_AGE_DAYS = 15; // older means the fund was merged or wound up
const MAX_FACTS_AGE_DAYS = 120; // one quarter, and a month to publish
const MAX_MISSING = 0.05; // of all funds, before a source counts as broken
const WORKERS = 3; // leaves room for people who are waiting for a screen

// Index values need a licence. Until `benchmark_index_values` holds them (under these codes), the
// Direct plan of a fund that tracks the index stands in: it trails the index only by its small cost.
const INDICES = {
  NIFTY_100_TRI: "147666", // Axis Nifty 100 Index Fund
  NIFTY_500_TRI: "147625", // Motilal Oswal Nifty 500 Index Fund
  NIFTY_MIDCAP_150_TRI: "147622", // Motilal Oswal Nifty Midcap 150 Index Fund
  NIFTY_SMALLCAP_250_TRI: "147623", // Motilal Oswal Nifty Smallcap 250 Index Fund
} as const;
const RISK_FREE = "119833"; // SBI Overnight Fund, Direct plan

const ALL: Mix = { NIFTY_500_TRI: 1 };
type Mix = Partial<Record<keyof typeof INDICES, number>>;
/** Sectoral and thematic funds are left out: one category, but no common benchmark and no real peers. */
const BENCHMARKS = new Map<string, Mix>(
  Object.entries({
    "Large Cap": { NIFTY_100_TRI: 1 },
    "Large & Mid Cap": { NIFTY_100_TRI: 0.5, NIFTY_MIDCAP_150_TRI: 0.5 }, // how Nifty LargeMidcap 250 is made up
    "Mid Cap": { NIFTY_MIDCAP_150_TRI: 1 },
    "Small Cap": { NIFTY_SMALLCAP_250_TRI: 1 },
    "Multi Cap": { NIFTY_100_TRI: 0.5, NIFTY_MIDCAP_150_TRI: 0.25, NIFTY_SMALLCAP_250_TRI: 0.25 }, // Nifty 500 Multicap 50:25:25
    "Flexi Cap": ALL,
    Focused: ALL,
    Value: ALL,
    Contra: ALL,
    "Dividend Yield": ALL,
    ELSS: ALL,
  } satisfies Record<string, Mix>).map(([category, mix]) => [categoryKey(category), mix]),
);

function isScored(s: Scheme): boolean {
  const model = modelFor(s.subCategory);
  if (model === "EQUITY") return s.category === "Equity" && BENCHMARKS.has(categoryKey(s.subCategory));
  return model === "DEBT" && s.category === "Debt";
}

const OTHER_PLAN = /\bdirect\b|idcw|dividend|income distribution|payout|reinvest|bonus|unclaimed|segregated|discontinued|institutional/i;

/**
 * One Regular Growth plan for each fund. The NAV file often leaves the plan out, so the name in the
 * AUM list decides where there is one. Of several that qualify, the largest is the fund's main plan.
 */
export function mainPlans(schemes: Scheme[], plans: Map<string, Plan>): Map<string, Scheme> {
  const out = new Map<string, Scheme>();
  for (const s of schemes) {
    const label = plans.get(s.code)?.name ?? s.name;
    if (OTHER_PLAN.test(label) || !/growth/i.test(label)) continue;
    const key = fundKey(s.name);
    const best = out.get(key);
    if (!best || (plans.get(s.code)?.crore ?? 0) > (plans.get(best.code)?.crore ?? 0)) out.set(key, s);
  }
  return out;
}

type Context = Pick<Deps, "db" | "now">;

async function freshFacts(ctx: Context, today: string): Promise<Map<string, Facts>> {
  const rows = await ctx.db.select().from(fundFacts).where(gte(fundFacts.asOf, addDays(today, -MAX_FACTS_AGE_DAYS)));
  return new Map(rows.map((r) => [r.amfiCode, r.factsJson as Facts]));
}

/** Throws when a source is down: a draft made from half the data would look like a real result. */
export async function liveFunds(ctx: Context, log: (text: string) => void = () => {}): Promise<{ funds: Fund[]; sourceName: string }> {
  const today = istDate(ctx.now());
  const month = monthBefore(today.slice(0, 7), 1); // the last complete month

  log("Reading expense ratios and fund sizes from AMFI...");
  const ters = await expenseRatios(today);
  const { period, plans } = await averageAum();
  const facts = await freshFacts(ctx, today);
  const listed = (await allSchemes()).filter((s) => isScored(s) && daysBetween(s.navDate, today) <= MAX_NAV_AGE_DAYS);
  const named = [...mainPlans(listed, plans)];
  if (!named.length) throw new Error("The live fund list is not available.");
  // AMFI gives an expense ratio for every fund. A name without one is a leftover plan of a fund that is
  // already here, or a mismatch to look into.
  const unknown = named.filter(([key]) => !ters.has(key)).map(([, s]) => `${s.name} (${s.code})`);
  if (unknown.length > named.length * MAX_MISSING) throw new Error(`AMFI's lists do not match: ${unknown.length} of ${named.length} funds have no expense ratio.`);
  if (unknown.length) console.warn(`[api/v1] fund scores leave out, because AMFI gives no expense ratio: ${unknown.join(", ")}`);
  const funds = named.filter(([key]) => ters.has(key)).map(([key, scheme]) => ({ key, scheme, since: null as string | null, navs: new Map() as MonthEnds }));

  log(`Reading the NAV history of ${funds.length} funds...`);
  let queue = [...funds];
  const worker = async () => {
    for (let f = queue.shift(); f; f = queue.shift()) {
      const series = await navHistory(f.scheme.code);
      if (!series.length || daysBetween(series.at(-1)!.date, today) > MAX_NAV_AGE_DAYS) continue;
      Object.assign(f, { since: series[0].date, navs: monthEnds(series) });
      if (queue.length && queue.length % 100 === 0) log(`  ${queue.length} to go`);
    }
  };
  await Promise.all(Array.from({ length: WORKERS }, worker));
  queue = funds.filter((f) => !f.since); // once more for those the service was too busy for
  await worker();
  const lost = funds.filter((f) => !f.since).length;
  if (lost > funds.length * MAX_MISSING) throw new Error(`The NAV history service gave nothing for ${lost} of ${funds.length} funds. Try again later.`);

  const returnsOf = async (code: string, name: string) => {
    const returns = monthlyReturns(monthEnds(await navHistory(code)), month);
    if (!returns) throw new Error(`There is no NAV history to ${month} for ${name} (${code}).`);
    return returns;
  };
  const official = await ctx.db.select().from(benchmarkIndexValues).where(gte(benchmarkIndexValues.valueOn, `${monthBefore(month, 37)}-01`)).orderBy(benchmarkIndexValues.valueOn);
  const indices = new Map<string, number[]>();
  let standIns = 0;
  for (const [index, code] of Object.entries(INDICES)) {
    const values = monthlyReturns(monthEnds(official.filter((v) => v.benchmarkCode === index).map((v) => ({ date: v.valueOn, nav: Number(v.closeValue) }))), month);
    if (!values) standIns++;
    indices.set(index, values ?? (await returnsOf(code, index)));
  }
  const riskFree = await returnsOf(RISK_FREE, "the risk-free rate");

  const groups = Map.groupBy(funds, (f) => categoryKey(f.scheme.subCategory));
  const out: Fund[] = [];
  for (const [category, peers] of [...groups].sort(([, a], [, b]) => b[0].scheme.category.localeCompare(a[0].scheme.category) || a[0].scheme.subCategory.localeCompare(b[0].scheme.subCategory))) {
    const mix = BENCHMARKS.get(category);
    const benchmark = mix && blend(Object.entries(mix).map(([index, weight]) => ({ weight, returns: indices.get(index)! })));
    const steady = consistency(peers.map((f) => f.navs), month);
    peers.forEach(({ key, scheme, since, navs }, i) => {
      const returns = benchmark ? monthlyReturns(navs, month) : null; // debt funds are not scored on these
      out.push({
        ...(Object.fromEntries(MEASURES.map((m) => [m, null])) as Record<Measure, null>),
        name: fundName(scheme.name),
        category: peers[0].scheme.subCategory,
        amfiCode: scheme.code,
        styleDrift: null,
        trackRecord: since ? daysBetween(since, today) / 365.25 : null,
        aum: fundSize(plans.get(scheme.code), key),
        ter: ters.get(key)!.ter,
        consistency: steady[i],
        downsideCapture: returns && downsideCapture(returns, benchmark!),
        sortino: returns && sortino(returns, riskFree),
        infoRatio: returns && infoRatio(returns, benchmark!),
        ...facts.get(scheme.code),
      });
    });
  }

  const terDate = [...ters.values()].reduce((max, t) => (t.date > max ? t.date : max), "");
  const sources = [`NAV history to ${month}`, `TER to ${terDate}`, `average AUM ${period}`];
  if (standIns) sources.push("index funds in place of the benchmarks");
  return { funds: out, sourceName: `${LIVE_SOURCE}: ${sources.join("; ")}` };
}

/** Starts the source name of every live run. */
export const LIVE_SOURCE = "Live data";
