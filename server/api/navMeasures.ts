// The factors that can be worked out from NAV history. No database access here.
// All of them use month-end NAVs. A fund without enough history gets null, never an estimate.
import type { NavPoint } from "../../shared/mf/types";

/** Last NAV of each month, by "YYYY-MM". */
export type MonthEnds = Map<string, number>;

const YEARS = 3; // period for Sortino, downside capture and information ratio
const WINDOW_ENDS = 36; // consistency looks at the 3 and 5-year periods that ended in the last 36 months
const MIN_WINDOWS = 12;
const MIN_DOWN_MONTHS = 6;

/** The month `back` months before `month`. */
export function monthBefore(month: string, back: number): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 - back, 1)).toISOString().slice(0, 7);
}

export const monthEnds = (series: NavPoint[]): MonthEnds => new Map(series.map((p) => [p.date.slice(0, 7), p.nav])); // sorted by date, so the last one stays

/** Monthly returns over the three years up to `month`, oldest first. Null when a month is missing. */
export function monthlyReturns(navs: MonthEnds, month: string): number[] | null {
  const points = Array.from({ length: YEARS * 12 + 1 }, (_, i) => navs.get(monthBefore(month, YEARS * 12 - i)));
  if (points.some((p) => p === undefined)) return null;
  return points.slice(1).map((p, i) => p! / points[i]! - 1);
}

/** Returns of an index that holds others in fixed shares, such as 50% large and 50% mid caps. */
export function blend(parts: { weight: number; returns: number[] }[]): number[] {
  return parts[0].returns.map((_, i) => parts.reduce((sum, p) => sum + p.weight * p.returns[i], 0));
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const annual = (monthly: number[], spread: number) => (spread > 0 ? (mean(monthly) / spread) * Math.sqrt(12) : null);

/** Yearly return above the risk-free rate, per unit of downside risk. */
export function sortino(fund: number[], riskFree: number[]): number | null {
  const excess = fund.map((r, i) => r - riskFree[i]);
  return annual(excess, Math.sqrt(mean(excess.map((r) => Math.min(0, r) ** 2))));
}

/** Yearly return above the benchmark, per unit of tracking error. */
export function infoRatio(fund: number[], benchmark: number[]): number | null {
  const active = fund.map((r, i) => r - benchmark[i]);
  const avg = mean(active);
  return annual(active, Math.sqrt(active.reduce((sum, r) => sum + (r - avg) ** 2, 0) / (active.length - 1)));
}

/** How much of the benchmark's fall the fund took, in percent, over the months the benchmark fell. */
export function downsideCapture(fund: number[], benchmark: number[]): number | null {
  const down = benchmark.flatMap((r, i) => (r < 0 ? [i] : []));
  if (down.length < MIN_DOWN_MONTHS) return null;
  const perMonth = (xs: number[]) => down.reduce((product, i) => product * (1 + xs[i]), 1) ** (1 / down.length) - 1;
  return (100 * perMonth(fund)) / perMonth(benchmark);
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * For each fund of a category, the share of its 3 and 5-year periods that did better than the
 * category's median. A new period starts every month.
 */
export function consistency(category: MonthEnds[], month: string): (number | null)[] {
  const wins = category.map(() => 0);
  const periods = category.map(() => 0);
  for (const years of [3, 5]) {
    for (let back = 0; back < WINDOW_ENDS; back++) {
      const end = monthBefore(month, back);
      const start = monthBefore(end, years * 12);
      const growth = category.map((navs) => (navs.has(start) && navs.has(end) ? navs.get(end)! / navs.get(start)! : null));
      const known = growth.filter((g) => g !== null);
      if (known.length < 2) continue;
      const middle = median(known);
      growth.forEach((g, i) => {
        if (g === null) return;
        periods[i]++;
        if (g > middle) wins[i]++;
      });
    }
  }
  return category.map((_, i) => (periods[i] >= MIN_WINDOWS ? (100 * wins[i]) / periods[i] : null));
}
