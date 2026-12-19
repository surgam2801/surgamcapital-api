// Version 1 of the fund scoring rules, as first agreed. It is written to the database once, when the
// database has no scoring rules at all; from then on the database is what counts. Changing this file
// changes nothing in a database that already has it: make a new version instead (npm run shelf -- rules).
import type { ScoringRules } from "./fundScore";

const ALL = { NIFTY_500_TRI: 1 };

export const FIRST_SCORING_VERSION: Omit<ScoringRules, "status"> = {
  version: 1,
  note: "First version, from the fund scoring plan",
  minCoverage: 50,
  shelfSize: 3,
  minShelfScore: null, // not decided yet; under 50 is only flagged for the reviewer
  cheapestTerPct: 60,
  shelfValidMonths: 3, // one quarter
  factsMaxAgeDays: 120, // one quarter, and a month to publish
  riskFreeAmfiCode: "119833", // SBI Overnight Fund, Direct plan
  factors: [
    { model: "EQUITY", measure: "consistency", weight: 25, lowerIsBetter: false },
    { model: "EQUITY", measure: "downsideCapture", weight: 20, lowerIsBetter: true },
    { model: "EQUITY", measure: "sortino", weight: 15, lowerIsBetter: false },
    { model: "EQUITY", measure: "infoRatio", weight: 15, lowerIsBetter: false },
    { model: "EQUITY", measure: "ter", weight: 10, lowerIsBetter: true },
    { model: "EQUITY", measure: "managerTenure", weight: 10, lowerIsBetter: false },
    { model: "EQUITY", measure: "top10Weight", weight: 5, lowerIsBetter: true },
    { model: "DEBT", measure: "creditQuality", weight: 30, lowerIsBetter: false },
    // Years outside the duration range SEBI allows the category; 0 is inside.
    { model: "DEBT", measure: "durationGap", weight: 20, lowerIsBetter: true },
    { model: "DEBT", measure: "consistency", weight: 20, lowerIsBetter: false },
    { model: "DEBT", measure: "ter", weight: 15, lowerIsBetter: true },
    { model: "DEBT", measure: "top10Weight", weight: 15, lowerIsBetter: true },
  ],
  filters: [
    { model: "EQUITY", measure: "trackRecord", minValue: 5 },
    { model: "EQUITY", measure: "aum", minValue: 500 },
    { model: "EQUITY", measure: "managerTenure", minValue: 2 },
    { model: "DEBT", measure: "trackRecord", minValue: 3 },
    // The plan gives the AUM minimum for equity only, as an example. Debt uses the same until decided.
    { model: "DEBT", measure: "aum", minValue: 500 },
    { model: "DEBT", measure: "managerTenure", minValue: 2 },
  ],
  // Sectoral and thematic funds are left out: one category, but no common benchmark and no real peers.
  categories: [
    ...(
      [
        ["Large Cap Fund", { NIFTY_100_TRI: 1 }],
        ["Large & Mid Cap Fund", { NIFTY_100_TRI: 0.5, NIFTY_MIDCAP_150_TRI: 0.5 }], // how Nifty LargeMidcap 250 is made up
        ["Mid Cap Fund", { NIFTY_MIDCAP_150_TRI: 1 }],
        ["Small Cap Fund", { NIFTY_SMALLCAP_250_TRI: 1 }],
        ["Multi Cap Fund", { NIFTY_100_TRI: 0.5, NIFTY_MIDCAP_150_TRI: 0.25, NIFTY_SMALLCAP_250_TRI: 0.25 }], // Nifty 500 Multicap 50:25:25
        ["Flexi Cap Fund", ALL],
        ["Focused Fund", ALL],
        ["Value Fund", ALL],
        ["Contra Fund", ALL],
        ["Dividend Yield Fund", ALL],
        ["ELSS", ALL],
      ] as const
    ).map(([category, benchmark]) => ({ category, model: "EQUITY" as const, benchmark: { ...benchmark } as Record<string, number> })),
    ...[
      "Overnight Fund",
      "Liquid Fund",
      "Ultra Short Duration Fund",
      "Ultra Short to Short Term Fund", // was Low Duration Fund
      "Money Market Fund",
      "Short Duration Fund",
      "Medium Duration Fund",
      "Medium to Long Term Fund",
      "Long Term Fund",
      "Dynamic Bond",
      "Corporate Bond Fund",
      "Credit Risk Fund",
      "Banking and PSU Fund",
      "Gilt Fund",
      "10-year Constant Maturity Gilt Fund",
      "Floating Interest Rates Fund", // was Floater Fund
    ].map((category) => ({ category, model: "DEBT" as const, benchmark: null })),
  ],
  // Index values need a licence. Until benchmark_index_values holds them, the Direct plan of a fund
  // that tracks the index stands in: it trails the index only by its small cost.
  indices: [
    { code: "NIFTY_100_TRI", standInAmfiCode: "147666", standInName: "Axis Nifty 100 Index Fund" },
    { code: "NIFTY_500_TRI", standInAmfiCode: "147625", standInName: "Motilal Oswal Nifty 500 Index Fund" },
    { code: "NIFTY_MIDCAP_150_TRI", standInAmfiCode: "147622", standInName: "Motilal Oswal Nifty Midcap 150 Index Fund" },
    { code: "NIFTY_SMALLCAP_250_TRI", standInAmfiCode: "147623", standInName: "Motilal Oswal Nifty Smallcap 250 Index Fund" },
  ],
};
