// The draft proposal for one goal: the model portfolio's category mix, the monthly SIP the goal needs
// (with a low and a high case), and the risk limits it must stay within. No database access here, and
// no fund is chosen: an advisor (an ARN/EUIN holder) picks the funds from the approved shelf.
//
// Numbers come from the "MFD Scoring Model v1" workbook (Model_Portfolios and SIP_Calculator sheets),
// and the limits from the plan's "Riskometer limits by profile". They are illustrative starting points
// that the advisory and compliance leads must confirm; change them here, with a test.
import type { Composure, Portfolio, Tier } from "./riskRules";

export type AssetClass = "Equity" | "Hybrid" | "Debt" | "Cash-like";

/** Expected yearly returns by asset class: assumptions, never promises. */
export const EXPECTED_RETURN_PCT: Record<AssetClass, number> = { Equity: 10, Hybrid: 8.5, Debt: 6.5, "Cash-like": 6 };

/** The low and high cases are the expected return minus and plus this many points. */
export const RETURN_RANGE_PCT = 2;

type Line = { category: string; assetClass: AssetClass; weightPct: number };

/** Categories whose schemes usually carry a High or Very High riskometer. */
const HIGH_RISK = new Set(["Large Cap", "Flexi Cap", "Mid Cap", "Small Cap", "Balanced Advantage"]);
const MID_SMALL = new Set(["Mid Cap", "Small Cap"]);

export const MODEL_PORTFOLIOS: Record<Portfolio, Line[]> = {
  GROWTH: [
    { category: "Large Cap", assetClass: "Equity", weightPct: 30 },
    { category: "Flexi Cap", assetClass: "Equity", weightPct: 30 },
    { category: "Mid Cap", assetClass: "Equity", weightPct: 15 },
    { category: "Small Cap", assetClass: "Equity", weightPct: 5 },
    { category: "Short Duration", assetClass: "Debt", weightPct: 20 },
  ],
  GROWTH_LITE: [
    { category: "Large Cap", assetClass: "Equity", weightPct: 25 },
    { category: "Flexi Cap", assetClass: "Equity", weightPct: 25 },
    { category: "Mid Cap", assetClass: "Equity", weightPct: 10 },
    { category: "Balanced Advantage", assetClass: "Hybrid", weightPct: 15 },
    { category: "Short Duration", assetClass: "Debt", weightPct: 25 },
  ],
  RETIREE: [
    { category: "Large Cap", assetClass: "Equity", weightPct: 15 },
    { category: "Balanced Advantage", assetClass: "Hybrid", weightPct: 25 },
    { category: "Corporate Bond", assetClass: "Debt", weightPct: 30 },
    { category: "Short Duration", assetClass: "Debt", weightPct: 30 },
  ],
  SHORT_TERM_GOAL: [
    { category: "Liquid", assetClass: "Cash-like", weightPct: 30 },
    { category: "Money Market", assetClass: "Cash-like", weightPct: 40 },
    { category: "Arbitrage", assetClass: "Cash-like", weightPct: 30 },
  ],
};

/** Most of a portfolio that may sit in High or Very High risk categories, and in mid and small caps. */
export type Limits = { highRiskPct: number; midSmallPct: number };

export function limitsFor(tier: Tier, composure: Composure | null): Limits {
  switch (tier) {
    case "CONSERVATIVE":
      return { highRiskPct: 40, midSmallPct: 0 };
    case "MODERATE":
      // Profiles from before version 2 have no composure; they keep version 1's Growth for 7+ years.
      return composure === "PASSED" || composure === null ? { highRiskPct: 80, midSmallPct: 20 } : { highRiskPct: 75, midSmallPct: 10 };
    case "MODERATELY_AGGRESSIVE":
      return { highRiskPct: 90, midSmallPct: 25 };
    case "AGGRESSIVE":
      return { highRiskPct: 100, midSmallPct: 35 };
  }
}

export const portfolioReturnPct = (portfolio: Portfolio) =>
  Math.round(MODEL_PORTFOLIOS[portfolio].reduce((n, l) => n + (l.weightPct * EXPECTED_RETURN_PCT[l.assetClass]) / 100, 0) * 100) / 100;

/**
 * Monthly SIP, paid at the start of each month, that grows to `target` in `years`. The yearly rate is
 * turned into its monthly equivalent, (1 + R)^(1/12) - 1, as the workbook does.
 */
export function monthlySip(target: number, yearlyPct: number, years: number): number {
  const n = Math.round(years * 12);
  if (target <= 0) return 0;
  if (n <= 0) return target;
  const r = Math.pow(1 + Math.max(0, yearlyPct) / 100, 1 / 12) - 1;
  return r === 0 ? target / n : target / (((Math.pow(1 + r, n) - 1) / r) * (1 + r));
}

const to100 = (n: number) => Math.round(n / 100) * 100;

export type ProposalInput = {
  portfolio: Portfolio;
  tier: Tier;
  composure: Composure | null;
  years: number;
  targetAmount: number; // in rupees at the goal date
  savedAmount: number; // already invested for the goal, today
};

export function draftProposal(p: ProposalInput) {
  const expectedReturnPct = portfolioReturnPct(p.portfolio);
  const shortfallAt = (pct: number) => Math.max(0, p.targetAmount - p.savedAmount * Math.pow(1 + Math.max(0, pct) / 100, p.years));
  const sipAt = (pct: number) => to100(monthlySip(shortfallAt(pct), pct, p.years));
  const sip = {
    // A lower return needs a larger SIP: "low" is the low-return case.
    lowReturnCase: sipAt(expectedReturnPct - RETURN_RANGE_PCT),
    expected: sipAt(expectedReturnPct),
    highReturnCase: sipAt(expectedReturnPct + RETURN_RANGE_PCT),
  };
  const lines = MODEL_PORTFOLIOS[p.portfolio].map((l) => ({
    ...l,
    expectedReturnPct: EXPECTED_RETURN_PCT[l.assetClass],
    monthlySip: to100((sip.expected * l.weightPct) / 100),
  }));
  const limits = limitsFor(p.tier, p.composure);
  const highRiskPct = lines.filter((l) => HIGH_RISK.has(l.category)).reduce((n, l) => n + l.weightPct, 0);
  const midSmallPct = lines.filter((l) => MID_SMALL.has(l.category)).reduce((n, l) => n + l.weightPct, 0);
  const checks = [
    { code: "HIGH_RISK_SHARE", passed: highRiskPct <= limits.highRiskPct, detail: `${highRiskPct}% in High or Very High risk categories; the limit for this profile is ${limits.highRiskPct}%.` },
    { code: "MID_SMALL_SHARE", passed: midSmallPct <= limits.midSmallPct, detail: `${midSmallPct}% in mid and small caps; the limit for this profile is ${limits.midSmallPct}%.` },
    { code: "WEIGHTS_TOTAL", passed: lines.reduce((n, l) => n + l.weightPct, 0) === 100, detail: "Category weights add up to 100%." },
  ];
  return { portfolio: p.portfolio, expectedReturnPct, sip, lines, limits, checks };
}
