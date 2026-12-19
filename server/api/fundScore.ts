// Scores funds against the others in their SEBI category and picks the approved-shelf candidates.
// No database access here: the rules (weights, filters, categories, shelf size...) are data, read by
// scoringRules.ts and passed in. What stays here is the method: percentiles within a category, a
// weighted score over the numbers we have, and a filter that a missing number cannot pass.
// The percentiles only mean something when the sheet holds every fund in a category, not a shortlist.

export type Model = "EQUITY" | "DEBT";

export const MEASURES = ["trackRecord", "aum", "ter", "managerTenure", "consistency", "downsideCapture", "sortino", "infoRatio", "top10Weight", "creditQuality", "durationGap"] as const;
export type Measure = (typeof MEASURES)[number];

/** One fund to score. Percentages are plain numbers: 1.65 is 1.65%. Null means not given. */
export type Fund = {
  name: string;
  category: string;
  amfiCode: string | null;
  styleDrift: boolean | null;
} & Record<Measure, number | null>;

type Percentiles = Partial<Record<Measure, number>>;
type Factor = { weight: number; lowerIsBetter: boolean };

/** One version of the scoring rules, as stored in the fund_scoring_* tables. */
export type ScoringRules = {
  version: number;
  status: "DRAFT" | "ACTIVE" | "RETIRED";
  note: string | null;
  minCoverage: number;
  shelfSize: number;
  minShelfScore: number | null;
  cheapestTerPct: number | null;
  shelfValidMonths: number;
  factsMaxAgeDays: number;
  riskFreeAmfiCode: string;
  factors: { model: Model; measure: Measure; weight: number; lowerIsBetter: boolean }[];
  filters: { model: Model; measure: Measure; minValue: number }[];
  categories: { category: string; model: Model; benchmark: Record<string, number> | null }[];
  indices: { code: string; standInAmfiCode: string; standInName: string }[];
};

export const factorsOf = (rules: ScoringRules, model: Model): [Measure, Factor][] =>
  rules.factors.filter((f) => f.model === model).map((f) => [f.measure, { weight: f.weight, lowerIsBetter: f.lowerIsBetter }]);

/** The rules' entry for a category, under any of its AMFI names; undefined when it is not scored. */
export const categoryRule = (rules: ScoringRules, category: string) => rules.categories.find((c) => categoryKey(c.category) === categoryKey(category));

const UNIT: Partial<Record<Measure, string>> = { trackRecord: "years", aum: "crore", managerTenure: "years" };

export const LABEL: Record<Measure, string> = {
  trackRecord: "track record",
  aum: "AUM",
  ter: "TER",
  managerTenure: "manager tenure",
  consistency: "rolling consistency",
  downsideCapture: "downside capture",
  sortino: "Sortino",
  infoRatio: "information ratio",
  top10Weight: "top-10 weight",
  creditQuality: "credit quality",
  durationGap: "duration gap",
};

/**
 * "Large & Mid Cap Fund" and "large and mid cap" are the same, and so are "ELSS" and "ELSS- Tax Saver
 * Fund". AMFI is also renaming debt categories fund by fund ("Short Duration Fund" becomes "Short
 * Term Fund"), so the old and the new name count as one.
 */
export const categoryKey = (c: string) =>
  c
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/\bduration\b/g, "term")
    .replace(/\blow term\b/g, "ultra short to short term")
    .replace(/\bdynamic bond\b/g, "dynamic term")
    .replace(/\bfloater\b/g, "floating interest rates")
    .replace(/\b(funds?|debt|tax saver)\b/g, "")
    .replace(/[^a-z0-9]/g, "");

/** Share of the other funds that are below `value`, 0 to 100. The same as Excel's PERCENTRANK. */
const pct = (value: number, all: number[]) => (100 * all.filter((v) => v < value).length) / (all.length - 1);

export type Scored = Fund & {
  model: Model;
  percentiles: Percentiles; // 100 is always the best fund
  failures: string[]; // empty when the fund passes every filter
  score: number | null; // over the factors we have; null under the rules' minimum coverage
  rank: number | null; // among the funds that pass
  onShelf: boolean;
};

/** Share of the score's weight that rests on real numbers. Under 100 the score is provisional. */
export const coverage = (rules: ScoringRules, model: Model, percentiles: Percentiles) =>
  factorsOf(rules, model).reduce((sum, [key, { weight }]) => sum + (percentiles[key] === undefined ? 0 : weight), 0);

const MISSING = / missing$/;
/** A fund's failures, split into filters it fails and numbers we do not have. */
export const splitFailures = (failures: string[]) => ({
  failures: failures.filter((f) => !MISSING.test(f)),
  missing: failures.filter((f) => MISSING.test(f)).map((f) => f.replace(MISSING, "")),
});

function scoreCategory(rules: ScoringRules, funds: Fund[], model: Model): Scored[] {
  const factors = factorsOf(rules, model);
  const ters = funds.map((x) => x.ter).filter((v) => v !== null);
  const scored = funds.map((f): Scored => {
    const percentiles: Scored["percentiles"] = {};
    for (const [key, { lowerIsBetter }] of factors) {
      const value = f[key];
      if (value === null) continue;
      const all = funds.map((x) => x[key]).filter((v) => v !== null);
      percentiles[key] = all.length === 1 ? 100 : lowerIsBetter ? 100 - pct(value, all) : pct(value, all);
    }
    const missing = factors.filter(([key]) => f[key] === null).map(([key]) => key);
    const known = coverage(rules, model, percentiles);
    const score = known < rules.minCoverage ? null : factors.reduce((sum, [key, { weight }]) => sum + (weight / known) * (percentiles[key] ?? 0), 0);

    const failures: string[] = [];
    const filters = rules.filters.filter((x) => x.model === model);
    for (const { measure, minValue } of filters) {
      const value = f[measure];
      if (value !== null && value < minValue) failures.push(`${LABEL[measure]} under ${minValue}${UNIT[measure] ? ` ${UNIT[measure]}` : ""}`);
    }
    const cheap = rules.cheapestTerPct;
    if (cheap !== null && f.ter !== null) {
      const terPercentile = ters.length === 1 ? 100 : 100 - pct(f.ter, ters);
      if (terPercentile < 100 - cheap) failures.push(`TER not in the cheapest ${cheap}%`);
    }
    if (f.styleDrift) failures.push("style drift");
    if (rules.minShelfScore !== null && score !== null && score < rules.minShelfScore) failures.push(`score under ${rules.minShelfScore}`);
    // A value we do not have cannot pass a filter, and keeps the fund off the shelf.
    const needed = new Set<Measure>([...filters.map((x) => x.measure), ...(cheap === null ? [] : (["ter"] as Measure[])), ...missing]);
    for (const key of needed) if (f[key] === null) failures.push(`${LABEL[key]} missing`);
    return { ...f, model, percentiles, failures, score, rank: null, onShelf: false };
  });
  scored
    .filter((f) => !f.failures.length)
    .sort((a, b) => b.score! - a.score! || a.name.localeCompare(b.name))
    .forEach((f, i) => Object.assign(f, { rank: i + 1, onShelf: i < rules.shelfSize }));
  return scored;
}

export function scoreFunds(rules: ScoringRules, funds: Fund[]): Scored[] {
  const groups = new Map<string, Fund[]>();
  for (const f of funds) groups.set(categoryKey(f.category), [...(groups.get(categoryKey(f.category)) ?? []), f]);
  return [...groups.values()].flatMap((group) => {
    const rule = categoryRule(rules, group[0].category);
    if (!rule) throw new Error(`${group[0].category}: this category is not scored under fund scoring rules version ${rules.version}.`);
    return scoreCategory(rules, group, rule.model);
  });
}

type Result = Pick<Scored, "name" | "category" | "styleDrift" | "failures" | "score" | "rank" | "onShelf">;

/** Results by category, in the order they came: ranked funds, then those that only miss numbers, then those that fail. */
export function byCategory<T extends Result>(scored: T[]): { category: string; funds: T[] }[] {
  return [...new Set(scored.map((f) => categoryKey(f.category)))].map((key) => {
    const funds = scored.filter((f) => categoryKey(f.category) === key);
    const { category } = funds[0];
    const fails = (f: T) => Number(splitFailures(f.failures).failures.length > 0);
    funds.sort((a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9) || fails(a) - fails(b) || (b.score ?? -1) - (a.score ?? -1));
    return { category, funds };
  });
}

/** What the person signing off should look at. None of it keeps a fund off the shelf. */
export function concerns(rules: ScoringRules, scored: Result[]): string[] {
  const out: string[] = [];
  const gaps = new Map<string, string[]>();
  for (const { category, funds: peers } of byCategory(scored)) {
    const shelf = peers.filter((f) => f.onShelf);
    // Numbers that no fund of the category has: one line for all such categories, not one for each.
    const gap = splitFailures(peers[0].failures).missing.filter((m) => peers.every((f) => f.failures.includes(`${m} missing`)));
    if (gap.length) {
      gaps.set(gap.join(", "), [...(gaps.get(gap.join(", ")) ?? []), category]);
      continue;
    }
    if (peers.length < 5) out.push(`${category}: only ${peers.length} compared, so the percentiles say little.`);
    if (shelf.length < Math.min(2, rules.shelfSize)) out.push(`${category}: ${shelf.length || "no"} fund${shelf.length === 1 ? "" : "s"} on the shelf; the plan asks for 2 to ${rules.shelfSize}.`);
    for (const f of shelf) {
      // With a minimum score set, a fund under it is never on the shelf.
      if (rules.minShelfScore === null && f.score! < 50) out.push(`${f.name}: on the shelf with a score of only ${f.score!.toFixed(1)}.`);
      if (f.styleDrift === null) out.push(`${f.name}: style drift was not checked.`);
    }
  }
  return [...[...gaps].map(([gap, categories]) => `No data for ${gap}, so no fund can go on the shelf yet: ${categories.join(", ")}.`), ...out];
}

// ---------------------------------------------------------------------------
// Reading the sheet
// ---------------------------------------------------------------------------

// Column titles up to the first bracket, as in the fund sheet. Other columns are ignored.
const COLUMNS: Record<string, keyof Fund> = {
  "fund name": "name",
  "sebi category": "category",
  "amfi code": "amfiCode",
  "style drift": "styleDrift",
  "track record": "trackRecord",
  aum: "aum",
  ter: "ter",
  "mgr tenure": "managerTenure",
  "rolling consistency": "consistency",
  "downside capture": "downsideCapture",
  sortino: "sortino",
  "information ratio": "infoRatio",
  "top-10 weight": "top10Weight",
  "credit quality": "creditQuality",
  "duration gap": "durationGap",
};

/** Splits CSV, or text copied from a spreadsheet (tabs), into cells. Quotes may hold commas. */
function cells(text: string): string[][] {
  const tab = text.split(/\r?\n/, 1)[0].includes("\t");
  const rows: string[][] = [[""]];
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const row = rows.at(-1)!;
    if (c === '"') {
      if (quoted && text[i + 1] === '"') row[row.length - 1] += text[++i];
      else quoted = !quoted;
    } else if (quoted) row[row.length - 1] += c;
    else if (c === (tab ? "\t" : ",")) row.push("");
    else if (c === "\n") rows.push([""]);
    else if (c !== "\r") row[row.length - 1] += c;
  }
  return rows;
}

export function parseSheet(text: string): Fund[] {
  const [head, ...rows] = cells(text.replace(/^﻿/, ""));
  const keys = head.map((h) => COLUMNS[h.split("(")[0].trim().toLowerCase()]);
  for (const key of ["name", "category"] as const) if (!keys.includes(key)) throw new Error('The first row needs the column titles, including "Fund name" and "SEBI category".');
  const funds: Fund[] = [];
  const seen = new Set<string>();
  for (const [i, row] of rows.entries()) {
    const f = { name: "", category: "", amfiCode: null, styleDrift: null, ...Object.fromEntries(MEASURES.map((m) => [m, null])) } as Fund;
    const bad = (column: string, value: string) => new Error(`Row ${i + 2}: "${value}" is not valid for ${column}.`);
    for (const [j, key] of keys.entries()) {
      const value = (row[j] ?? "").trim();
      if (!key || !value || value === "-") continue;
      if (key === "name" || key === "category" || key === "amfiCode") f[key] = value;
      else if (key === "styleDrift") {
        if (!/^(yes|no)$/i.test(value)) throw bad("style drift (Yes or No)", value);
        f.styleDrift = /^yes$/i.test(value);
      } else {
        const n = Number(value.replace(/[,%₹\s]/g, "") || NaN);
        if (!Number.isFinite(n)) throw bad(LABEL[key], value);
        f[key] = n;
      }
    }
    if (!f.name) continue;
    if (!f.category) throw new Error(`Row ${i + 2}: ${f.name} has no SEBI category.`);
    for (const id of [f.name.toLowerCase(), ...(f.amfiCode ? [`code ${f.amfiCode}`] : [])]) {
      if (seen.has(id)) throw new Error(`Row ${i + 2}: ${f.name} is in the sheet twice.`);
      seen.add(id);
    }
    funds.push(f);
  }
  if (!funds.length) throw new Error("The sheet has no funds.");
  return funds;
}
