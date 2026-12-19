// The fund scoring rules, read from the fund_scoring_* tables (see drizzle/schema.ts). Each change is
// a new version: copy the one in use, edit the draft, check it, activate it. Drafts and shelves keep
// the version they were scored under, so a version that has been in use is never edited or removed.
import { desc, eq, max } from "drizzle-orm";
import { fundScoringCategories, fundScoringFactors, fundScoringFilters, fundScoringIndices, fundScoringVersions } from "../../drizzle/schema";
import type { Conn, Db } from "./db";
import { isDuplicate } from "./db";
import { categoryKey, MEASURES, type Measure, type Model, type ScoringRules } from "./fundScore";
import { FIRST_SCORING_VERSION } from "./scoringRulesV1";

const MODELS: Model[] = ["EQUITY", "DEBT"];
const isMeasure = (m: string): m is Measure => (MEASURES as readonly string[]).includes(m);

/** Everything that would make a version unusable. Empty means it may be activated. */
export function scoringProblems(r: ScoringRules): string[] {
  const out: string[] = [];
  const within = (name: string, value: number | null, low: number, high: number, optional = false) => {
    if (value === null ? !optional : !Number.isInteger(value) || value < low || value > high) out.push(`${name} must be a whole number from ${low} to ${high}${optional ? ", or empty" : ""}.`);
  };
  within("min_coverage", r.minCoverage, 1, 100);
  within("shelf_size", r.shelfSize, 1, 10);
  within("min_shelf_score", r.minShelfScore, 0, 100, true);
  within("cheapest_ter_pct", r.cheapestTerPct, 1, 100, true);
  within("shelf_valid_months", r.shelfValidMonths, 1, 12);
  within("facts_max_age_days", r.factsMaxAgeDays, 30, 400);
  if (!/^\d{1,9}$/.test(r.riskFreeAmfiCode)) out.push("risk_free_amfi_code must be an AMFI code.");
  if (!r.categories.length) out.push("No category is scored.");

  for (const model of MODELS) {
    const factors = r.factors.filter((f) => f.model === model);
    if (!r.categories.some((c) => c.model === model)) continue;
    for (const f of factors) {
      if (!isMeasure(f.measure)) out.push(`${model} factor "${f.measure}" is not a known measure: ${MEASURES.join(", ")}.`);
      if (!Number.isInteger(f.weight) || f.weight <= 0) out.push(`${model} factor ${f.measure}: the weight must be a whole number above 0.`);
    }
    const total = factors.reduce((n, f) => n + f.weight, 0);
    if (total !== 100) out.push(`The ${model} weights add up to ${total}; they must add up to 100.`);
    for (const f of r.filters.filter((x) => x.model === model)) {
      if (!isMeasure(f.measure)) out.push(`${model} filter "${f.measure}" is not a known measure.`);
      if (!(f.minValue >= 0)) out.push(`${model} filter ${f.measure}: the minimum must be 0 or more.`);
    }
  }

  const indexCodes = new Set(r.indices.map((i) => i.code));
  for (const i of r.indices) {
    if (!/^[A-Z0-9_]{1,32}$/.test(i.code)) out.push(`Index code "${i.code}" must be capital letters, digits and _.`);
    if (!/^\d{1,9}$/.test(i.standInAmfiCode)) out.push(`Index ${i.code}: stand_in_amfi_code must be an AMFI code.`);
  }
  const seen = new Map<string, string>();
  for (const c of r.categories) {
    const key = categoryKey(c.category);
    if (seen.has(key)) out.push(`"${c.category}" and "${seen.get(key)}" are the same category.`);
    seen.set(key, c.category);
    if (c.model === "DEBT" && c.benchmark !== null) out.push(`${c.category}: debt categories have no benchmark; leave benchmark_json empty.`);
    if (c.model === "EQUITY") {
      const parts = Object.entries(c.benchmark ?? {});
      if (!parts.length) out.push(`${c.category}: an equity category needs a benchmark.`);
      for (const [code, share] of parts) {
        if (!indexCodes.has(code)) out.push(`${c.category}: the benchmark uses ${code}, which is not in fund_scoring_indices.`);
        if (!(share > 0)) out.push(`${c.category}: each share of the benchmark must be above 0.`);
      }
      const sum = parts.reduce((n, [, share]) => n + share, 0);
      if (parts.length && Math.abs(sum - 1) > 0.001) out.push(`${c.category}: the benchmark shares add up to ${sum}; they must add up to 1.`);
    }
  }
  return out;
}

export async function loadScoringRules(db: Conn, version: number): Promise<ScoringRules | null> {
  const [head] = await db.select().from(fundScoringVersions).where(eq(fundScoringVersions.version, version)).limit(1);
  if (!head) return null;
  const factors = await db.select().from(fundScoringFactors).where(eq(fundScoringFactors.version, version)).orderBy(fundScoringFactors.id);
  const filters = await db.select().from(fundScoringFilters).where(eq(fundScoringFilters.version, version)).orderBy(fundScoringFilters.id);
  const categories = await db.select().from(fundScoringCategories).where(eq(fundScoringCategories.version, version)).orderBy(fundScoringCategories.id);
  const indices = await db.select().from(fundScoringIndices).where(eq(fundScoringIndices.version, version)).orderBy(fundScoringIndices.id);
  return {
    version,
    status: head.status,
    note: head.note,
    minCoverage: head.minCoverage,
    shelfSize: head.shelfSize,
    minShelfScore: head.minShelfScore,
    cheapestTerPct: head.cheapestTerPct,
    shelfValidMonths: head.shelfValidMonths,
    factsMaxAgeDays: head.factsMaxAgeDays,
    riskFreeAmfiCode: head.riskFreeAmfiCode,
    // An unknown measure is kept as it is, so the check can name it.
    factors: factors.map((f) => ({ model: f.model, measure: f.measure as Measure, weight: f.weight, lowerIsBetter: f.lowerIsBetter })),
    filters: filters.map((f) => ({ model: f.model, measure: f.measure as Measure, minValue: Number(f.minValue) })),
    categories: categories.map((c) => ({ category: c.category, model: c.model, benchmark: (c.benchmarkJson as Record<string, number> | null) ?? null })),
    indices: indices.map(({ code, standInAmfiCode, standInName }) => ({ code, standInAmfiCode, standInName })),
  };
}

async function insertScoringRules(tx: Conn, r: Omit<ScoringRules, "status">, status: ScoringRules["status"], activatedAt?: Date) {
  const { version } = r;
  await tx.insert(fundScoringVersions).values({
    version,
    status,
    minCoverage: r.minCoverage,
    shelfSize: r.shelfSize,
    minShelfScore: r.minShelfScore,
    cheapestTerPct: r.cheapestTerPct,
    shelfValidMonths: r.shelfValidMonths,
    factsMaxAgeDays: r.factsMaxAgeDays,
    riskFreeAmfiCode: r.riskFreeAmfiCode,
    note: r.note,
    activatedAt,
  });
  if (r.factors.length) await tx.insert(fundScoringFactors).values(r.factors.map((f) => ({ version, ...f })));
  if (r.filters.length) await tx.insert(fundScoringFilters).values(r.filters.map((f) => ({ version, ...f, minValue: String(f.minValue) })));
  if (r.categories.length) await tx.insert(fundScoringCategories).values(r.categories.map((c) => ({ version, category: c.category, model: c.model, benchmarkJson: c.benchmark })));
  if (r.indices.length) await tx.insert(fundScoringIndices).values(r.indices.map((i) => ({ version, ...i })));
}

/** The rules in use. A database with none at all gets the first version. */
export async function activeScoringRules(db: Db): Promise<ScoringRules> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const [head] = await db.select({ version: fundScoringVersions.version }).from(fundScoringVersions).where(eq(fundScoringVersions.status, "ACTIVE")).limit(1);
    if (head) return (await loadScoringRules(db, head.version))!;
    const [any] = await db.select({ version: fundScoringVersions.version }).from(fundScoringVersions).limit(1);
    if (any) break;
    try {
      await db.transaction((tx) => insertScoringRules(tx, FIRST_SCORING_VERSION, "ACTIVE", new Date()));
    } catch (err) {
      if (!isDuplicate(err)) throw err; // another process wrote it first
    }
  }
  throw new Error("No fund scoring rules are in use. Activate a version: npm run shelf -- rules list");
}

/** The rules a draft was scored under. Drafts from before the rules were data used version 1. */
export async function scoringRulesOf(db: Db, version: number | null): Promise<ScoringRules> {
  const v = version ?? FIRST_SCORING_VERSION.version;
  const rules = await loadScoringRules(db, v);
  if (rules) return rules;
  if (v === FIRST_SCORING_VERSION.version) return activeScoringRules(db).then(async () => (await loadScoringRules(db, v))!);
  throw new Error(`Fund scoring rules version ${v} is missing, but a draft uses it.`);
}

export const scoringVersions = (db: Db) => db.select().from(fundScoringVersions).orderBy(desc(fundScoringVersions.version));

/** A new draft, copied from the given version or the one in use. Returns its number. */
export async function copyScoringRules(db: Db, from?: number): Promise<number> {
  const source = from === undefined ? await activeScoringRules(db) : await loadScoringRules(db, from);
  if (!source) throw new Error(`There is no version ${from}.`);
  return db.transaction(async (tx) => {
    const [{ top }] = await tx.select({ top: max(fundScoringVersions.version) }).from(fundScoringVersions);
    const version = (top ?? 0) + 1;
    await insertScoringRules(tx, { ...source, version, note: `Copied from version ${source.version}` }, "DRAFT");
    return version;
  });
}

/** Puts a checked draft in use; the version in use until now is retired. New drafts are scored under it. */
export async function activateScoringRules(db: Db, version: number, approvedBy: string, now: Date): Promise<void> {
  if (approvedBy.trim().split(/\s+/).length < 2) throw new Error("Give the full name of the person approving it.");
  const rules = await loadScoringRules(db, version);
  if (!rules) throw new Error(`There is no version ${version}.`);
  if (rules.status !== "DRAFT") throw new Error(`Version ${version} is ${rules.status.toLowerCase()}; only a draft can be activated. Copy it to make a new draft.`);
  const found = scoringProblems(rules);
  if (found.length) throw new Error(`Version ${version} cannot be activated:\n${found.map((p) => `  - ${p}`).join("\n")}`);
  await db.transaction(async (tx) => {
    await tx.update(fundScoringVersions).set({ status: "RETIRED" }).where(eq(fundScoringVersions.status, "ACTIVE"));
    await tx.update(fundScoringVersions).set({ status: "ACTIVE", approvedBy: approvedBy.trim(), activatedAt: now }).where(eq(fundScoringVersions.version, version));
  });
}

/** Removes a draft that is no longer wanted. Versions that have been in use are kept for good. */
export async function deleteScoringDraft(db: Db, version: number): Promise<void> {
  const rules = await loadScoringRules(db, version);
  if (!rules) throw new Error(`There is no version ${version}.`);
  if (rules.status !== "DRAFT") throw new Error(`Version ${version} has been in use, so it is kept.`);
  await db.transaction(async (tx) => {
    await tx.delete(fundScoringFactors).where(eq(fundScoringFactors.version, version));
    await tx.delete(fundScoringFilters).where(eq(fundScoringFilters.version, version));
    await tx.delete(fundScoringCategories).where(eq(fundScoringCategories.version, version));
    await tx.delete(fundScoringIndices).where(eq(fundScoringIndices.version, version));
    await tx.delete(fundScoringVersions).where(eq(fundScoringVersions.version, version));
  });
}
