// Scores funds against the others in their SEBI category and picks the approved-shelf candidates.
// No database access here. The percentiles only mean something when the sheet holds every fund in a
// category, not a shortlist.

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
type Factor = { weight: number; lowerIsBetter?: true };
export const FACTORS: Record<Model, Partial<Record<Measure, Factor>>> = {
  EQUITY: {
    consistency: { weight: 25 },
    downsideCapture: { weight: 20, lowerIsBetter: true },
    sortino: { weight: 15 },
    infoRatio: { weight: 15 },
    ter: { weight: 10, lowerIsBetter: true },
    managerTenure: { weight: 10 },
    top10Weight: { weight: 5, lowerIsBetter: true },
  },
  DEBT: {
    creditQuality: { weight: 30 },
    durationGap: { weight: 20, lowerIsBetter: true }, // years outside the range the category allows; 0 is inside
    consistency: { weight: 20 },
    ter: { weight: 15, lowerIsBetter: true },
    top10Weight: { weight: 15, lowerIsBetter: true },
  },
};

// The plan gives the AUM minimum for equity only, as an example. Debt uses the same until decided.
export const RULES = { trackRecord: { EQUITY: 5, DEBT: 3 }, aum: { EQUITY: 500, DEBT: 500 }, cheapestPct: 60, managerTenure: 2, shelfSize: 3 };

/** With less than this share of the weight a score would say too little, so none is given. */
export const MIN_COVERAGE = 50;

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

/** Null for categories the plan has no factors for, such as hybrid and index funds. */
export function modelFor(category: string): Model | null {
  const c = category.toLowerCase();
  if (/hybrid|savings|arbitrage|allocation|advantage|index|etf|fof|fund of funds|gold|retirement|child/.test(c)) return null;
  if (/\bcap\b|elss|focused|value|contra|dividend yield|sectoral|thematic/.test(c)) return "EQUITY";
  if (/liquid|overnight|duration|\bterm\b|money market|bond|credit risk|banking|gilt|floater|floating/.test(c)) return "DEBT";
  return null;
}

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
  score: number | null; // over the factors we have; null under MIN_COVERAGE
  rank: number | null; // among the funds that pass
  onShelf: boolean;
};

/** Share of the score's weight that rests on real numbers. Under 100 the score is provisional. */
export const coverage = (model: Model, percentiles: Percentiles) => Object.entries(FACTORS[model]).reduce((sum, [key, { weight }]) => sum + (percentiles[key as Measure] === undefined ? 0 : weight), 0);

const MISSING = / missing$/;
/** A fund's failures, split into filters it fails and numbers we do not have. */
export const splitFailures = (failures: string[]) => ({
  failures: failures.filter((f) => !MISSING.test(f)),
  missing: failures.filter((f) => MISSING.test(f)).map((f) => f.replace(MISSING, "")),
});

function scoreCategory(funds: Fund[], model: Model): Scored[] {
  const factors = Object.entries(FACTORS[model]) as [Measure, Factor][];
  const scored = funds.map((f): Scored => {
    const percentiles: Scored["percentiles"] = {};
    for (const [key, { lowerIsBetter }] of factors) {
      const value = f[key];
      if (value === null) continue;
      const all = funds.map((x) => x[key]).filter((v) => v !== null);
      percentiles[key] = all.length === 1 ? 100 : lowerIsBetter ? 100 - pct(value, all) : pct(value, all);
    }
    const missing = factors.filter(([key]) => f[key] === null).map(([key]) => key);
    const known = coverage(model, percentiles);
    const score = known < MIN_COVERAGE ? null : factors.reduce((sum, [key, { weight }]) => sum + (weight / known) * (percentiles[key] ?? 0), 0);

    const failures: string[] = [];
    const atLeast = (key: "trackRecord" | "aum" | "managerTenure", least: number, unit: string) => {
      const value = f[key];
      if (value !== null && value < least) failures.push(`${LABEL[key]} under ${least} ${unit}`);
    };
    atLeast("trackRecord", RULES.trackRecord[model], "years");
    atLeast("aum", RULES.aum[model], "crore");
    atLeast("managerTenure", RULES.managerTenure, "years");
    if (percentiles.ter !== undefined && percentiles.ter < 100 - RULES.cheapestPct) failures.push(`TER not in the cheapest ${RULES.cheapestPct}%`);
    if (f.styleDrift) failures.push("style drift");
    // A value we do not have cannot pass a filter, and keeps the fund off the shelf.
    const needed = new Set<Measure>(["trackRecord", "aum", "managerTenure", ...missing]);
    for (const key of needed) if (f[key] === null) failures.push(`${LABEL[key]} missing`);
    return { ...f, model, percentiles, failures, score, rank: null, onShelf: false };
  });
  scored
    .filter((f) => !f.failures.length)
    .sort((a, b) => b.score! - a.score! || a.name.localeCompare(b.name))
    .forEach((f, i) => Object.assign(f, { rank: i + 1, onShelf: i < RULES.shelfSize }));
  return scored;
}

export function scoreFunds(funds: Fund[]): Scored[] {
  const groups = new Map<string, Fund[]>();
  for (const f of funds) groups.set(categoryKey(f.category), [...(groups.get(categoryKey(f.category)) ?? []), f]);
  return [...groups.values()].flatMap((group) => {
    const model = modelFor(group[0].category);
    if (!model) throw new Error(`${group[0].category}: there are no scoring factors for this category, only for equity and debt.`);
    return scoreCategory(group, model);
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
export function concerns(scored: Result[]): string[] {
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
    if (shelf.length < 2) out.push(`${category}: ${shelf.length || "no"} fund${shelf.length === 1 ? "" : "s"} on the shelf; the plan asks for 2 to 3.`);
    for (const f of shelf) {
      if (f.score! < 50) out.push(`${f.name}: on the shelf with a score of only ${f.score!.toFixed(1)}.`);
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
