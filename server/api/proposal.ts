// The draft proposal for one goal: the model portfolio's category mix, the monthly SIP the goal needs
// (with a low and a high case), and the risk limits it must stay within. No database access here, and
// no fund is chosen: an advisor (an ARN/EUIN holder) picks the funds from the approved shelf.
//
// The mixes, expected returns and limits are data in the risk_* tables, read as `ProposalRules` and
// versioned with the questionnaire (see riskQuestionnaireV2.ts for the first set, taken from the
// "MFD Scoring Model v1" workbook and the plan's "Riskometer limits by profile"). They are illustrative
// starting points that the advisory and compliance leads must confirm before a version is activated.
import type { Composure, Portfolio, ProposalRules, Tier } from "./riskRules";

/** Most of a portfolio that may sit in High or Very High risk categories, and in mid and small caps. */
export type Limits = { highRiskPct: number; midSmallPct: number };

// Profiles from before version 2 have no composure; they keep version 1's Growth for 7+ years, so they
// are held to the limits of an investor who passed.
const passed = (composure: Composure | null) => composure === "PASSED" || composure === null;

export function limitsFor(rules: ProposalRules, tier: Tier, composure: Composure | null): Limits {
  const row = rules.limits.find((l) => l.tier === tier && l.composurePassed === passed(composure));
  if (!row) throw new Error(`No riskometer limit for ${tier}.`);
  return { highRiskPct: row.highRiskPct, midSmallPct: row.midSmallPct };
}

export const linesOf = (rules: ProposalRules, portfolio: Portfolio) => rules.lines.filter((l) => l.portfolio === portfolio);

function returnOf(rules: ProposalRules, assetClass: string): number {
  const r = rules.returns.find((x) => x.assetClass === assetClass);
  if (!r) throw new Error(`No expected return for ${assetClass}.`);
  return r.expectedReturnPct;
}

export const portfolioReturnPct = (rules: ProposalRules, portfolio: Portfolio) =>
  Math.round(linesOf(rules, portfolio).reduce((n, l) => n + (l.weightPct * returnOf(rules, l.assetClass)) / 100, 0) * 100) / 100;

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

// Rounded to the nearest ₹100, but never down to nothing when something is needed.
const to100 = (n: number) => (n > 0 ? Math.max(100, Math.round(n / 100) * 100) : 0);

export type ProposalInput = {
  rules: ProposalRules;
  portfolio: Portfolio;
  tier: Tier;
  composure: Composure | null;
  years: number;
  targetAmount: number; // in rupees at the goal date
  savedAmount: number; // already invested for the goal, today
};

export function draftProposal(p: ProposalInput) {
  const expectedReturnPct = portfolioReturnPct(p.rules, p.portfolio);
  const range = p.rules.rangePct;
  const shortfallAt = (pct: number) => Math.max(0, p.targetAmount - p.savedAmount * Math.pow(1 + Math.max(0, pct) / 100, p.years));
  const sipAt = (pct: number) => to100(monthlySip(shortfallAt(pct), pct, p.years));
  const sip = {
    // A lower return needs a larger SIP: "low" is the low-return case.
    lowReturnCase: sipAt(expectedReturnPct - range),
    expected: sipAt(expectedReturnPct),
    highReturnCase: sipAt(expectedReturnPct + range),
  };
  const lines = linesOf(p.rules, p.portfolio).map((l) => ({
    category: l.category,
    assetClass: l.assetClass,
    weightPct: l.weightPct,
    expectedReturnPct: returnOf(p.rules, l.assetClass),
    monthlySip: to100((sip.expected * l.weightPct) / 100),
  }));
  // Rounding each line can leave the lines off the total by a few hundred: the biggest line takes the difference.
  const drift = sip.expected - lines.reduce((n, l) => n + l.monthlySip, 0);
  if (drift && lines.length) lines.reduce((a, b) => (b.weightPct > a.weightPct ? b : a)).monthlySip += drift;
  const limits = limitsFor(p.rules, p.tier, p.composure);
  const highRiskPct = linesOf(p.rules, p.portfolio).filter((l) => l.highRisk).reduce((n, l) => n + l.weightPct, 0);
  const midSmallPct = linesOf(p.rules, p.portfolio).filter((l) => l.midSmall).reduce((n, l) => n + l.weightPct, 0);
  const checks = [
    { code: "HIGH_RISK_SHARE", passed: highRiskPct <= limits.highRiskPct, detail: `${highRiskPct}% in High or Very High risk categories; the limit for this profile is ${limits.highRiskPct}%.` },
    { code: "MID_SMALL_SHARE", passed: midSmallPct <= limits.midSmallPct, detail: `${midSmallPct}% in mid and small caps; the limit for this profile is ${limits.midSmallPct}%.` },
    { code: "WEIGHTS_TOTAL", passed: lines.reduce((n, l) => n + l.weightPct, 0) === 100, detail: "Category weights add up to 100%." },
  ];
  return { portfolio: p.portfolio, expectedReturnPct, sip, lines, limits, checks };
}
