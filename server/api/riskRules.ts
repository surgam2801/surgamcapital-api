// The risk questionnaire's rules, read from the database (see the risk_* tables in drizzle/schema.ts).
// What is data: the questions, their answers and points, the tier bands, the model portfolios and how
// long a profile lasts. What stays here: the method. Each section's points are added up, and the lower
// of the two totals decides the tier, because being able to afford a loss and being able to stomach
// it are separate. From version 2 a third section, COMPOSURE, asks what the investor has actually done
// when prices fell. Past behaviour counts for more than stated intentions: it can lower the tier (a
// "say-do gap") and decides whether a goal may get the Growth portfolio.
import { and, asc, desc, eq, inArray, max } from "drizzle-orm";
import { riskAnswerOptions, riskAssetReturns, riskModelPortfolios, riskPortfolioLines, riskQuestionnaires, riskQuestions, riskRiskometerLimits, riskTierBands } from "../../drizzle/schema";
import type { Conn, Db } from "./db";
import { isDuplicate } from "./db";
import { ApiError, invalid } from "./http";
import { FIRST_VERSION } from "./riskQuestionnaireV1";

export const TIERS = riskTierBands.tier.enumValues; // from the most careful up
export type Tier = (typeof TIERS)[number];
export type Portfolio = (typeof riskModelPortfolios.portfolio.enumValues)[number];
export type Section = (typeof riskQuestions.section.enumValues)[number];
/** The sections whose totals are banded into tiers. */
export const SECTIONS: Section[] = ["CAPACITY", "TOLERANCE"];
/** Every section, in the order they are asked. COMPOSURE is optional (version 1 has none). */
export const ALL_SECTIONS: Section[] = ["CAPACITY", "TOLERANCE", "COMPOSURE"];
export type Composure = "PASSED" | "NOT_PASSED" | "UNTESTED";
export type Language = "en" | "hi" | "mr";

export type Words = { en: string; hi: string | null; mr: string | null };
export type Question = { code: string; section: Section; position: number; passMinPoints?: number | null; text: Words; options: { number: number; points: number; text: Words }[] };
/** What a goal proposal is built from (see proposal.ts). Absent on versions from before proposals. */
export type ProposalRules = {
  rangePct: number; // the low and high return cases are the expected return minus and plus this
  returns: { assetClass: string; expectedReturnPct: number }[];
  lines: { portfolio: Portfolio; category: string; assetClass: string; weightPct: number; highRisk: boolean; midSmall: boolean }[];
  limits: { tier: Tier; composurePassed: boolean; highRiskPct: number; midSmallPct: number }[];
};
export type Rules = {
  version: number;
  status: "DRAFT" | "ACTIVE" | "RETIRED";
  validMonths: number;
  note: string | null;
  questions: Question[];
  bands: { tier: Tier; minScore: number; maxScore: number }[];
  portfolios: { tier: Tier; fromYears: number; toYears: number | null; portfolio: Portfolio; withoutComposure?: Portfolio | null }[];
  proposal?: ProposalRules | null;
};
/** Question code to the number of the chosen answer. */
export type Answers = Record<string, number>;

export const say = (w: Words, language: Language) => w[language] || w.en;

// ---------------------------------------------------------------------------------------------
// The method

/** The lowest and highest total a section can add up to. */
export function sectionRange(rules: Rules, section: Section): [number, number] {
  const qs = rules.questions.filter((q) => q.section === section);
  const pts = (pick: (p: number[]) => number) => qs.reduce((n, q) => n + pick(q.options.map((o) => o.points)), 0);
  return [pts((p) => Math.min(...p)), pts((p) => Math.max(...p))];
}

export function tierFor(rules: Rules, total: number): Tier {
  const band = rules.bands.find((b) => total >= b.minScore && total <= b.maxScore);
  if (!band) throw new Error(`Risk questionnaire ${rules.version} has no tier for a total of ${total}.`);
  return band.tier;
}

export const hasComposure = (rules: Rules) => rules.questions.some((q) => q.section === "COMPOSURE");

/**
 * The highest tier that past behaviour supports. Someone who sold in a fall supports only the most
 * careful tier; someone with no fall to judge by, one step up; someone who held through one, any tier.
 */
export const SUPPORTED_BY: Record<Composure, Tier> = { NOT_PASSED: "CONSERVATIVE", UNTESTED: "MODERATE", PASSED: "AGGRESSIVE" };

/** How far the stated tolerance may run ahead of behaviour before the tier is lowered and flagged. */
export const SAY_DO_STEPS = 2;

/** Scores a full set of answers. Refuses a missing, unknown or extra answer. */
export function assess(rules: Rules, answers: Answers) {
  const known = new Set(rules.questions.map((q) => q.code));
  const extra = Object.keys(answers).find((code) => !known.has(code));
  if (extra) throw invalid(`answers.${extra}: There is no such question.`);
  const totals = { CAPACITY: 0, TOLERANCE: 0, COMPOSURE: 0 };
  let untested = false;
  let belowMinimum = false;
  for (const q of rules.questions) {
    const option = q.options.find((o) => o.number === answers[q.code]);
    if (!option) throw invalid(answers[q.code] === undefined ? "Answer every question to see your profile." : `answers.${q.code}: There is no such answer.`);
    totals[q.section] += option.points;
    if (q.section === "COMPOSURE") {
      if (option.points === 0) untested = true;
      else if (q.passMinPoints != null && option.points < q.passMinPoints) belowMinimum = true;
    }
  }
  const score = Math.min(totals.CAPACITY, totals.TOLERANCE);
  const base = { capacityScore: totals.CAPACITY, toleranceScore: totals.TOLERANCE, score, tier: tierFor(rules, score) };
  if (!hasComposure(rules)) return { ...base, composureScore: null, composure: null, sayDoGap: false };

  // Selling in a past fall outweighs having no history: it is evidence, the other is its absence.
  const composure: Composure = belowMinimum ? "NOT_PASSED" : untested ? "UNTESTED" : "PASSED";
  const stated = TIERS.indexOf(tierFor(rules, totals.TOLERANCE));
  const sayDoGap = stated - TIERS.indexOf(SUPPORTED_BY[composure]) >= SAY_DO_STEPS;
  const tier = sayDoGap ? TIERS[Math.max(0, TIERS.indexOf(base.tier) - 1)] : base.tier;
  return { ...base, tier, composureScore: totals.COMPOSURE, composure, sayDoGap };
}

/** The model portfolio for a goal. Without passed composure a row may name a more careful one. */
export function modelPortfolio(rules: Rules, tier: Tier, years: number, composure: Composure | null = null): Portfolio {
  const row = rules.portfolios.find((p) => p.tier === tier && years >= p.fromYears && (p.toYears === null || years < p.toYears));
  if (!row) throw new Error(`Risk questionnaire ${rules.version} has no model portfolio for ${tier} at ${years} years.`);
  return row.withoutComposure && composure !== "PASSED" ? row.withoutComposure : row.portfolio;
}

/** Everything that would make a version unusable. Empty means it may be activated. */
export function problems(rules: Rules): string[] {
  const out: string[] = [];
  if (!Number.isInteger(rules.validMonths) || rules.validMonths < 1 || rules.validMonths > 60) out.push("valid_months must be 1 to 60.");
  for (const section of SECTIONS) {
    if (!rules.questions.some((q) => q.section === section)) out.push(`The ${section} section has no questions.`);
    const positions = rules.questions.filter((q) => q.section === section).map((q) => q.position);
    if (new Set(positions).size !== positions.length) out.push(`Two ${section} questions have the same position.`);
  }
  const composurePositions = rules.questions.filter((q) => q.section === "COMPOSURE").map((q) => q.position);
  if (new Set(composurePositions).size !== composurePositions.length) out.push("Two COMPOSURE questions have the same position.");
  if (!hasComposure(rules) && rules.portfolios.some((p) => p.withoutComposure)) out.push("Model portfolios name a portfolio for investors without composure, but there are no COMPOSURE questions.");
  for (const q of rules.questions.filter((x) => x.section === "COMPOSURE")) {
    if (q.passMinPoints != null && !q.options.some((o) => o.points >= q.passMinPoints!)) out.push(`Question ${q.code}: no answer reaches its pass minimum of ${q.passMinPoints}.`);
  }
  for (const q of rules.questions) {
    if (q.section !== "COMPOSURE" && q.passMinPoints != null) out.push(`Question ${q.code}: only COMPOSURE questions may have a pass minimum.`);
    if (!/^[a-z][A-Za-z0-9]{0,31}$/.test(q.code)) out.push(`Question code "${q.code}" must be letters and digits, starting with a small letter.`);
    if (!q.text.en.trim()) out.push(`Question ${q.code} has no English text.`);
    if (q.options.length < 2) out.push(`Question ${q.code} needs at least two answers.`);
    q.options.forEach((o, i) => {
      if (o.number !== i + 1) out.push(`Question ${q.code}: answers must be numbered 1, 2, 3... with no gap.`);
      if (!Number.isInteger(o.points) || o.points < 0) out.push(`Question ${q.code}, answer ${o.number}: points must be a whole number, 0 or more.`);
      if (!o.text.en.trim()) out.push(`Question ${q.code}, answer ${o.number} has no English text.`);
    });
  }
  if (out.length) return out;

  // Bands: one per tier, from the most careful up, with no gap or overlap, covering every possible total.
  const bands = TIERS.map((tier) => rules.bands.find((b) => b.tier === tier));
  if (bands.some((b) => !b) || rules.bands.length !== TIERS.length) out.push(`There must be exactly one band for each tier: ${TIERS.join(", ")}.`);
  else {
    bands.forEach((b, i) => {
      if (b!.minScore > b!.maxScore) out.push(`The ${b!.tier} band starts above where it ends.`);
      if (i && b!.minScore !== bands[i - 1]!.maxScore + 1) out.push(`The ${b!.tier} band must start right after the ${bands[i - 1]!.tier} band ends (${bands[i - 1]!.maxScore + 1}).`);
    });
    const ranges = SECTIONS.map((s) => sectionRange(rules, s));
    const lowest = Math.min(...ranges.map((r) => r[0]));
    const highest = Math.max(...ranges.map((r) => r[1]));
    if (bands[0]!.minScore > lowest || bands[TIERS.length - 1]!.maxScore < highest) out.push(`The bands must cover every possible total, ${lowest} to ${highest}.`);
  }

  // Model portfolios: for each tier, from 0 years with no gap, the last row open-ended.
  for (const tier of TIERS) {
    const rows = rules.portfolios.filter((p) => p.tier === tier).sort((a, b) => a.fromYears - b.fromYears);
    if (!rows.length) out.push(`${tier} has no model portfolio.`);
    else if (rows[0].fromYears !== 0) out.push(`${tier}'s model portfolios must start at 0 years.`);
    rows.forEach((r, i) => {
      const last = i === rows.length - 1;
      if (last ? r.toYears !== null : r.toYears === null) out.push(`${tier}: only the last model portfolio row may be open-ended (to_years empty), and it must be.`);
      else if (!last && (r.toYears! <= r.fromYears || rows[i + 1].fromYears !== r.toYears)) out.push(`${tier}: the row from ${r.fromYears} years must end where the next one starts.`);
    });
  }
  if (rules.proposal) out.push(...proposalProblems(rules, rules.proposal));
  return out;
}

function proposalProblems(rules: Rules, p: ProposalRules): string[] {
  const out: string[] = [];
  if (!(p.rangePct >= 0 && p.rangePct <= 10)) out.push("The return range must be 0 to 10 points.");
  const classes = new Set<string>();
  for (const r of p.returns) {
    if (classes.has(r.assetClass)) out.push(`Asset class ${r.assetClass} has two expected returns.`);
    classes.add(r.assetClass);
    if (!(r.expectedReturnPct >= 0 && r.expectedReturnPct <= 30)) out.push(`The expected return of ${r.assetClass} must be 0 to 30%.`);
  }
  const used = new Set(rules.portfolios.flatMap((x) => [x.portfolio, x.withoutComposure]).filter((x): x is Portfolio => !!x));
  for (const portfolio of used) {
    const lines = p.lines.filter((l) => l.portfolio === portfolio);
    if (!lines.length) out.push(`Model portfolio ${portfolio} has no category mix.`);
    if (lines.reduce((n, l) => n + l.weightPct, 0) !== 100) out.push(`The weights of ${portfolio} must add up to 100.`);
    for (const l of lines) {
      if (!Number.isInteger(l.weightPct) || l.weightPct < 1 || l.weightPct > 100) out.push(`${portfolio}, ${l.category}: the weight must be a whole number from 1 to 100.`);
      if (!classes.has(l.assetClass)) out.push(`${portfolio}, ${l.category}: asset class ${l.assetClass} has no expected return.`);
      if (l.midSmall && !l.highRisk) out.push(`${portfolio}, ${l.category}: a mid or small cap category also counts as High risk.`);
    }
  }
  for (const tier of TIERS) {
    for (const composurePassed of [true, false]) {
      const rows = p.limits.filter((l) => l.tier === tier && l.composurePassed === composurePassed);
      if (rows.length !== 1) out.push(`There must be exactly one riskometer limit for ${tier} with composure ${composurePassed ? "passed" : "not passed"}.`);
      else if (rows[0].midSmallPct > rows[0].highRiskPct || rows[0].highRiskPct > 100 || rows[0].midSmallPct < 0) out.push(`${tier}: mid and small caps cannot exceed the High risk share, and the High risk share cannot exceed 100%.`);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// The database

export async function loadRules(db: Conn, version: number): Promise<Rules | null> {
  const [head] = await db.select().from(riskQuestionnaires).where(eq(riskQuestionnaires.version, version)).limit(1);
  if (!head) return null;
  const qs = await db.select().from(riskQuestions).where(eq(riskQuestions.version, version)).orderBy(asc(riskQuestions.section), asc(riskQuestions.position));
  const opts = qs.length ? await db.select().from(riskAnswerOptions).where(inArray(riskAnswerOptions.questionId, qs.map((q) => q.id))).orderBy(asc(riskAnswerOptions.number)) : [];
  const bands = await db.select().from(riskTierBands).where(eq(riskTierBands.version, version));
  const portfolios = await db.select().from(riskModelPortfolios).where(eq(riskModelPortfolios.version, version)).orderBy(asc(riskModelPortfolios.fromYears));
  const returns = await db.select().from(riskAssetReturns).where(eq(riskAssetReturns.version, version));
  const lines = await db.select().from(riskPortfolioLines).where(eq(riskPortfolioLines.version, version)).orderBy(asc(riskPortfolioLines.portfolio), asc(riskPortfolioLines.position));
  const limits = await db.select().from(riskRiskometerLimits).where(eq(riskRiskometerLimits.version, version));
  const words = (r: { textEn: string; textHi: string | null; textMr: string | null }): Words => ({ en: r.textEn, hi: r.textHi, mr: r.textMr });
  return {
    version,
    status: head.status,
    validMonths: head.validMonths,
    note: head.note,
    // Keep the order CAPACITY, TOLERANCE, COMPOSURE whatever the database's collation.
    questions: ALL_SECTIONS.flatMap((s) =>
      qs.filter((q) => q.section === s).map((q) => ({
        code: q.code,
        section: q.section,
        position: q.position,
        passMinPoints: q.passMinPoints,
        text: words(q),
        options: opts.filter((o) => o.questionId === q.id).map((o) => ({ number: o.number, points: o.points, text: words(o) })),
      })),
    ),
    bands: bands.map(({ tier, minScore, maxScore }) => ({ tier, minScore, maxScore })),
    portfolios: portfolios.map(({ tier, fromYears, toYears, portfolio, withoutComposure }) => ({ tier, fromYears, toYears, portfolio, withoutComposure })),
    proposal:
      head.returnRangePct === null
        ? null
        : {
            rangePct: Number(head.returnRangePct),
            returns: returns.map((r) => ({ assetClass: r.assetClass, expectedReturnPct: Number(r.expectedReturnPct) })),
            lines: lines.map(({ portfolio, category, assetClass, weightPct, highRisk, midSmall }) => ({ portfolio, category, assetClass, weightPct, highRisk, midSmall })),
            limits: limits.map(({ tier, composurePassed, highRiskPct, midSmallPct }) => ({ tier, composurePassed, highRiskPct, midSmallPct })),
          },
  };
}

async function insertRules(tx: Conn, rules: Omit<Rules, "status">, status: Rules["status"], extra: { approvedBy?: string; activatedAt?: Date } = {}) {
  const { version } = rules;
  await tx.insert(riskQuestionnaires).values({ version, status, validMonths: rules.validMonths, note: rules.note, returnRangePct: rules.proposal ? String(rules.proposal.rangePct) : null, ...extra });
  for (const q of rules.questions) {
    await tx.insert(riskQuestions).values({ version, code: q.code, section: q.section, position: q.position, passMinPoints: q.passMinPoints ?? null, textEn: q.text.en, textHi: q.text.hi, textMr: q.text.mr });
    const [{ id }] = await tx.select({ id: riskQuestions.id }).from(riskQuestions).where(and(eq(riskQuestions.version, version), eq(riskQuestions.code, q.code)));
    await tx.insert(riskAnswerOptions).values(q.options.map((o) => ({ questionId: id, number: o.number, points: o.points, textEn: o.text.en, textHi: o.text.hi, textMr: o.text.mr })));
  }
  await tx.insert(riskTierBands).values(rules.bands.map((b) => ({ version, ...b })));
  await tx.insert(riskModelPortfolios).values(rules.portfolios.map((p) => ({ version, ...p, withoutComposure: p.withoutComposure ?? null })));
  const pr = rules.proposal;
  if (pr?.returns.length) await tx.insert(riskAssetReturns).values(pr.returns.map((r) => ({ version, assetClass: r.assetClass, expectedReturnPct: String(r.expectedReturnPct) })));
  if (pr?.lines.length) {
    const seen: Record<string, number> = {};
    await tx.insert(riskPortfolioLines).values(pr.lines.map((l) => ({ version, ...l, position: (seen[l.portfolio] = (seen[l.portfolio] ?? 0) + 1) })));
  }
  if (pr?.limits.length) await tx.insert(riskRiskometerLimits).values(pr.limits.map((l) => ({ version, ...l })));
}

/** The questionnaire in use. A database with none at all gets the first version. */
export async function activeRules(db: Db): Promise<Rules> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const [head] = await db.select({ version: riskQuestionnaires.version }).from(riskQuestionnaires).where(eq(riskQuestionnaires.status, "ACTIVE")).limit(1);
    if (head) return (await loadRules(db, head.version))!;
    const [any] = await db.select({ version: riskQuestionnaires.version }).from(riskQuestionnaires).limit(1);
    if (any) break;
    try {
      await db.transaction((tx) => insertRules(tx, FIRST_VERSION, "ACTIVE", { activatedAt: new Date() }));
    } catch (err) {
      if (!isDuplicate(err)) throw err; // another request wrote it first
    }
  }
  throw new ApiError(503, "NOT_AVAILABLE", "The risk questionnaire is not available right now. Please try again later.");
}

/** Rules of a version a profile was saved under. They must exist: a version that has been used is never removed. */
export async function rulesOf(db: Db, version: number): Promise<Rules> {
  const rules = await loadRules(db, version);
  if (rules) return rules;
  if (version === FIRST_VERSION.version) return activeRules(db).then(() => loadRules(db, version) as Promise<Rules>);
  throw new Error(`Risk questionnaire ${version} is missing, but a saved profile uses it.`);
}

export async function versions(db: Db) {
  return db.select().from(riskQuestionnaires).orderBy(desc(riskQuestionnaires.version));
}

/** Adds a version written in code (such as version 2) as a draft under the next free number. Returns that number. */
export async function addDraft(db: Db, rules: Omit<Rules, "status" | "version">): Promise<number> {
  return db.transaction(async (tx) => {
    const [{ top }] = await tx.select({ top: max(riskQuestionnaires.version) }).from(riskQuestionnaires);
    const version = (top ?? 0) + 1;
    await insertRules(tx, { ...rules, version }, "DRAFT");
    return version;
  });
}

/** A new draft, copied from the given version or the active one. Returns its number. */
export async function copyVersion(db: Db, from?: number): Promise<number> {
  const source = from === undefined ? await activeRules(db) : await loadRules(db, from);
  if (!source) throw new Error(`There is no version ${from}.`);
  return db.transaction(async (tx) => {
    const [{ top }] = await tx.select({ top: max(riskQuestionnaires.version) }).from(riskQuestionnaires);
    const version = (top ?? 0) + 1;
    await insertRules(tx, { ...source, version, note: `Copied from version ${source.version}` }, "DRAFT");
    return version;
  });
}

/** Puts a checked draft in use; the version in use until now is retired. New profiles use it; saved ones keep theirs. */
export async function activateVersion(db: Db, version: number, approvedBy: string, now: Date): Promise<void> {
  if (approvedBy.trim().split(/\s+/).length < 2) throw new Error("Give the full name of the person approving it.");
  const rules = await loadRules(db, version);
  if (!rules) throw new Error(`There is no version ${version}.`);
  if (rules.status !== "DRAFT") throw new Error(`Version ${version} is ${rules.status.toLowerCase()}; only a draft can be activated. Copy it to make a new draft.`);
  const found = problems(rules);
  if (found.length) throw new Error(`Version ${version} cannot be activated:\n${found.map((p) => `  - ${p}`).join("\n")}`);
  await db.transaction(async (tx) => {
    await tx.update(riskQuestionnaires).set({ status: "RETIRED" }).where(eq(riskQuestionnaires.status, "ACTIVE"));
    await tx.update(riskQuestionnaires).set({ status: "ACTIVE", approvedBy: approvedBy.trim(), activatedAt: now }).where(eq(riskQuestionnaires.version, version));
  });
}

/** Removes a draft that is no longer wanted. Versions that have been in use are kept for good. */
export async function deleteDraft(db: Db, version: number): Promise<void> {
  const rules = await loadRules(db, version);
  if (!rules) throw new Error(`There is no version ${version}.`);
  if (rules.status !== "DRAFT") throw new Error(`Version ${version} has been in use, so it is kept.`);
  await db.transaction(async (tx) => {
    const ids = (await tx.select({ id: riskQuestions.id }).from(riskQuestions).where(eq(riskQuestions.version, version))).map((q) => q.id);
    if (ids.length) await tx.delete(riskAnswerOptions).where(inArray(riskAnswerOptions.questionId, ids));
    for (const t of [riskQuestions, riskTierBands, riskModelPortfolios, riskAssetReturns, riskPortfolioLines, riskRiskometerLimits, riskQuestionnaires] as const) await tx.delete(t).where(eq(t.version, version));
  });
}
