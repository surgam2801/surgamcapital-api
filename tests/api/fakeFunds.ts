// Replaces the live AMFI list and NAV history, so tests need no network and give fixed results.
import type { NavPoint, Scheme } from "../../shared/mf/types";

const DATE = "2026-12-11";
export const SCHEMES: Scheme[] = [
  { code: "1001", name: "Alpha Large Cap Fund - Regular Plan - Growth", amc: "Alpha", category: "Equity", subCategory: "Large Cap Fund", isin: "INF000A01001", nav: 100, navDate: DATE },
  { code: "1002", name: "Alpha Large & Mid Cap Fund - Regular Plan - Growth", amc: "Alpha", category: "Equity", subCategory: "Large & Mid Cap Fund", nav: 50, navDate: DATE },
  { code: "1003", name: "Beta ELSS Tax Saver - Regular Plan - Growth", amc: "Beta", category: "Equity", subCategory: "ELSS", nav: 20, navDate: DATE },
  { code: "1004", name: "Beta Liquid Fund - Regular Plan - Growth", amc: "Beta", category: "Debt", subCategory: "Liquid Fund", nav: 2000, navDate: DATE },
  { code: "1005", name: "Beta Nifty 50 Index Fund - Regular Plan - Growth", amc: "Beta", category: "Index & ETF", subCategory: "Index Funds", nav: 10, navDate: DATE },
  { code: "1006", name: "Alpha Gold Fund - Regular Plan - Growth", amc: "Alpha", category: "Other", subCategory: "FoF Domestic", nav: 30, navDate: DATE },
  { code: "1007", name: "Beta Nifty 50 ETF", amc: "Beta", category: "Index & ETF", subCategory: "Equity ETF", nav: 250, navDate: DATE },
];

/** Two years of daily NAVs that double in a straight line up to today's NAV. */
export function history(code: string): NavPoint[] {
  const s = SCHEMES.find((x) => x.code === code);
  if (!s) return [];
  const end = Date.parse(DATE);
  return Array.from({ length: 731 }, (_, i) => ({ date: new Date(end - (730 - i) * 86_400_000).toISOString().slice(0, 10), nav: (s.nav / 2) * (1 + i / 730) }));
}

export const amfi = {
  allSchemes: async () => [...SCHEMES],
  getScheme: async (code: string) => SCHEMES.find((s) => s.code === code) ?? null,
  dataStatus: () => ({ source: "amfi" as const, schemes: SCHEMES.length, lastRefreshed: "2026-12-12T01:00:00.000Z" }),
  ensureLoaded: async () => {},
};
/** Set `down` to act out an outage of the NAV history service. */
export const historyService = { down: false };
export const navs = { navHistory: async (code: string) => (historyService.down ? [] : history(code)) };
