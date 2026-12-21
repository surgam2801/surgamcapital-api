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
import { categoryKey, categoryRule, MEASURES, type Fund, type Measure, type ScoringRules } from "./fundScore";
import { blend, consistency, downsideCapture, infoRatio, monthBefore, monthEnds, monthlyReturns, sortino, type MonthEnds } from "./navMeasures";

/** What a facts sheet may set. The rest comes from live sources. */
export const FACT_KEYS = ["managerTenure", "top10Weight", "creditQuality", "durationGap", "styleDrift"] as const;
export type Facts = Partial<Pick<Fund, (typeof FACT_KEYS)[number]>>;

const MAX_NAV_AGE_DAYS = 15; // older means the fund was merged or wound up
const MAX_MISSING = 0.05; // of all funds, before a source counts as broken
const WORKERS = 3; // leaves room for people who are waiting for a screen

// Which categories are scored, their benchmarks, and the index funds that stand in for index values
// come from the scoring rules (fund_scoring_categories and fund_scoring_indices). Index values need a
// licence: until `benchmark_index_values` holds them, the stand-in fund's returns are used.

/** In the rules, and an equity category with a benchmark or a debt category. */
function isScored(rules: ScoringRules, s: Scheme): boolean {
  const rule = categoryRule(rules, s.subCategory);
  if (rule?.model === "EQUITY") return s.category === "Equity" && rule.benchmark !== null;
  return rule?.model === "DEBT" && s.category === "Debt";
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

/** Starts the source name of made-up facts (server/mock/fundFacts.ts), so a draft that used them says so. */
export const SAMPLE_FACTS = "SAMPLE facts, made up for development";

async function freshFacts(ctx: Context, today: string, maxAgeDays: number): Promise<{ facts: Map<string, Facts>; samples: Set<string> }> {
  const rows = await ctx.db.select().from(fundFacts).where(gte(fundFacts.asOf, addDays(today, -maxAgeDays)));
  return { facts: new Map(rows.map((r) => [r.amfiCode, r.factsJson as Facts])), samples: new Set(rows.filter((r) => r.sourceName.startsWith(SAMPLE_FACTS)).map((r) => r.amfiCode)) };
}

/** Throws when a source is down: a draft made from half the data would look like a real result. */
export async function liveFunds(ctx: Context, rules: ScoringRules, log: (text: string) => void = () => {}): Promise<{ funds: Fund[]; sourceName: string }> {
  const today = istDate(ctx.now());
  const month = monthBefore(today.slice(0, 7), 1); // the last complete month

  log("Reading expense ratios and fund sizes from AMFI...");
  const ters = await expenseRatios(today);
  const { period, plans } = await averageAum();
  const { facts, samples } = await freshFacts(ctx, today, rules.factsMaxAgeDays);
  const listed = (await allSchemes()).filter((s) => isScored(rules, s) && daysBetween(s.navDate, today) <= MAX_NAV_AGE_DAYS);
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
  const used = new Set(rules.categories.flatMap((c) => Object.keys(c.benchmark ?? {})));
  for (const { code: index, standInAmfiCode } of rules.indices.filter((i) => used.has(i.code))) {
    const values = monthlyReturns(monthEnds(official.filter((v) => v.benchmarkCode === index).map((v) => ({ date: v.valueOn, nav: Number(v.closeValue) }))), month);
    if (!values) standIns++;
    indices.set(index, values ?? (await returnsOf(standInAmfiCode, index)));
  }
  const riskFree = await returnsOf(rules.riskFreeAmfiCode, "the risk-free rate");

  const groups = Map.groupBy(funds, (f) => categoryKey(f.scheme.subCategory));
  const out: Fund[] = [];
  for (const [, peers] of [...groups].sort(([, a], [, b]) => b[0].scheme.category.localeCompare(a[0].scheme.category) || a[0].scheme.subCategory.localeCompare(b[0].scheme.subCategory))) {
    const mix = categoryRule(rules, peers[0].scheme.subCategory)?.benchmark ?? undefined;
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
  const sampled = out.filter((f) => samples.has(f.amfiCode!)).length;
  if (sampled) sources.push(`MADE-UP SAMPLE facts for ${sampled} funds, not for real advice`);
  return { funds: out, sourceName: `${LIVE_SOURCE}: ${sources.join("; ")}` };
}

/** Starts the source name of every live run. */
export const LIVE_SOURCE = "Live data";
