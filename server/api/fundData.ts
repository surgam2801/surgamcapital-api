// Turns AMFI's scheme list and NAV history into what the app shows. No database access here.
import type { NavPoint, Scheme } from "../../shared/mf/types";
import { addMonths, daysBetween } from "./dates";

const GROUP: Record<Scheme["category"], string> = {
  Equity: "Equity Scheme",
  Debt: "Debt Scheme",
  Hybrid: "Hybrid Scheme",
  Solution: "Solution Oriented Scheme",
  "Index & ETF": "Other Scheme",
  Other: "Other Scheme",
};

const has = (text: string, words: string[]) => words.some((w) => text.includes(w));

export const categoryName = (s: Scheme) => (s.subCategory === s.category ? GROUP[s.category] : `${GROUP[s.category]} - ${s.subCategory}`);
export const codeOf = (text: string) => text.toUpperCase().replace(/&/g, " AND ").replace(/[^A-Z0-9]+/g, "_").replace(/^_|_$/g, "");
export const categoryCode = (s: Scheme) => codeOf(categoryName(s));

/** The app's fund classes, from the category name. Follows the app's AmfiSchemeClassification. */
export function schemeClass(category: string): string {
  const v = category.toLowerCase();
  if (has(v, ["elss", "tax saver"])) return "ELSS";
  if (has(v, ["overseas", "international", "foreign", "global"])) return "International";
  if (has(v, ["gold", "silver"])) return "Gold";
  if (v.includes("liquid")) return "Liquid";
  if (has(v, ["hybrid", "arbitrage", "balanced", "blended", "life cycle", "child", "retirement"])) return "Hybrid";
  if (has(v, ["index", "etf", "exchange traded"])) return "Index";
  if (has(v, ["debt", "income", "gilt", "fixed term"])) return "Debt";
  if (has(v, ["equity", "growth"])) return "Equity";
  if (has(v, ["fof domestic", "fund of funds"])) return "Hybrid";
  return "Other";
}

const FOREIGN = ["nasdaq", "s&p 500", "s & p 500", "overseas", "international", "global", "world", "us equity", "us bluechip", "greater china", "hang seng", "msci", "emerging markets", "asean", "japan", "europe", "nyse"];
const BONDS = ["gilt", "sdl", "g-sec", "gsec", "bond", "t-bill", "psu debt", "debt", "ibx", "liquid", "1d rate"];

/** What the money is invested in: drives the allocation chart. Index funds are split by their name. */
export function assetClass(s: Scheme): string {
  const name = s.name.toLowerCase();
  const sub = s.subCategory.toLowerCase();
  if (s.category === "Equity" || s.category === "Debt" || s.category === "Hybrid") return s.category;
  if (has(name, ["gold", "silver"]) || has(sub, ["gold", "silver"])) return "Gold";
  if (has(sub, ["overseas", "international"]) || has(name, FOREIGN)) return "International";
  if (s.category === "Solution" || has(sub, ["hybrid", "life cycle"])) return "Hybrid";
  if (has(sub, ["debt", "gilt", "income"])) return "Debt";
  if (has(name, BONDS)) return "Debt";
  if (s.category === "Index & ETF" || has(sub, ["equity", "growth"])) return "Equity";
  return has(sub, ["fof", "fund of fund"]) ? "Hybrid" : "Other";
}

/** The app's browse tiles. Null when a fund belongs to none of them. */
export function browseGroup(s: Scheme): string | null {
  const sub = s.subCategory.toLowerCase();
  if (has(sub, ["elss", "tax saver"])) return "ELSS";
  const cls = assetClass(s);
  if (cls === "Gold" || cls === "International") return cls;
  if (has(sub, ["index", "etf"])) return "Index";
  if (has(sub, ["large & mid", "large and mid"])) return "Large & Mid Cap";
  for (const cap of ["Multi Cap", "Flexi Cap", "Large Cap", "Mid Cap", "Small Cap"]) if (sub.includes(cap.toLowerCase())) return cap;
  return s.category === "Equity" ? "Other Equity" : null;
}

/** ETF units are bought through a stockbroker, not by a mutual fund order. "ETF FoF" funds are fine. */
export const isExchangeTraded = (s: Scheme) => /\betfs?\b/i.test(s.subCategory) && !/\b(fof|fund of funds?)\b/i.test(`${s.subCategory} ${s.name}`);

const RISK = ["LOW", "LOW_TO_MODERATE", "MODERATE", "MODERATELY_HIGH", "HIGH", "VERY_HIGH"];
/** The fund house's published riskometer (1 to 6). We never work it out from the category. */
export const riskLabel = (level: number | null | undefined) => (level ? (RISK[level - 1] ?? null) : null);

export type Metric = {
  period: string;
  value: number | null;
  status: "AVAILABLE" | "UNAVAILABLE";
  methodology: "ABSOLUTE" | "CAGR";
  startDate: string | null;
  endDate: string | null;
  asOfDate: string | null;
  distributionsIncluded: boolean;
  dataSource: string | null;
};

const PERIODS: [string, number][] = [["1M", 1], ["3M", 3], ["6M", 6], ["1Y", 12], ["3Y", 36], ["5Y", 60], ["10Y", 120]];
const round2 = (n: number) => Math.round(n * 100) / 100;

/** The last point on or before `date`. `series` is sorted by date. */
export function pointOn(series: NavPoint[], date: string): NavPoint | null {
  let lo = 0;
  let hi = series.length - 1;
  let best: NavPoint | null = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (series[mid].date <= date) {
      best = series[mid];
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return best;
}

/** Returns up to one year are absolute; longer ones are per year (CAGR). */
export function performance(series: NavPoint[], source: string): Metric[] {
  const last = series.at(-1);
  const first = series[0];
  const metric = (period: string, annual: boolean, start: NavPoint | null): Metric => {
    const base = { period, methodology: annual ? ("CAGR" as const) : ("ABSOLUTE" as const), distributionsIncluded: false };
    if (!start || !last || start.nav <= 0 || start.date >= last.date) {
      return { ...base, value: null, status: "UNAVAILABLE", startDate: null, endDate: null, asOfDate: last?.date ?? null, dataSource: last ? source : null };
    }
    const ratio = last.nav / start.nav;
    const value = annual ? Math.pow(ratio, 365 / daysBetween(start.date, last.date)) - 1 : ratio - 1;
    return { ...base, value: round2(value * 100), status: "AVAILABLE", startDate: start.date, endDate: last.date, asOfDate: last.date, dataSource: source };
  };
  const out = PERIODS.map(([period, months]) => {
    if (!last) return metric(period, months > 12, null);
    const from = addMonths(last.date, -months);
    const start = first.date <= from ? pointOn(series, from) : null;
    // A long gap in the data would quote a return for the wrong period.
    return metric(period, months > 12, start && daysBetween(start.date, from) <= 15 ? start : null);
  });
  const age = last ? daysBetween(first.date, last.date) : 0;
  out.push(metric("SINCE_INCEPTION", age > 365, last ? first : null));
  return out;
}

export type Interval = "DAILY" | "WEEKLY" | "MONTHLY";

/** Keeps the last point of each week or month. */
export function thin(points: NavPoint[], interval: Interval): NavPoint[] {
  if (interval === "DAILY") return points;
  const key = (d: string) => (interval === "MONTHLY" ? d.slice(0, 7) : String(Math.floor((Date.parse(d) / 86_400_000 + 3) / 7)));
  return points.filter((p, i) => i === points.length - 1 || key(p.date) !== key(points[i + 1].date));
}
