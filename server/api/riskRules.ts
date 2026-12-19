// The risk questionnaire's rules, read from the database (see the risk_* tables in drizzle/schema.ts).
// What is data: the questions, their answers and points, the tier bands, the model portfolios and how
// long a profile lasts. What stays here: the method. Each section's points are added up, and the lower
// of the two totals decides the tier, because being able to afford a loss and being able to stomach
// it are separate.
import { and, asc, desc, eq, inArray, max } from "drizzle-orm";
import { riskAnswerOptions, riskModelPortfolios, riskQuestionnaires, riskQuestions, riskTierBands } from "../../drizzle/schema";
import type { Conn, Db } from "./db";
import { isDuplicate } from "./db";
import { ApiError, invalid } from "./http";
import { FIRST_VERSION } from "./riskQuestionnaireV1";

export const TIERS = riskTierBands.tier.enumValues; // from the most careful up
export type Tier = (typeof TIERS)[number];
export type Portfolio = (typeof riskModelPortfolios.portfolio.enumValues)[number];
export type Section = (typeof riskQuestions.section.enumValues)[number];
export const SECTIONS: Section[] = ["CAPACITY", "TOLERANCE"];
export type Language = "en" | "hi" | "mr";

export type Words = { en: string; hi: string | null; mr: string | null };
export type Question = { code: string; section: Section; position: number; text: Words; options: { number: number; points: number; text: Words }[] };
export type Rules = {
  version: number;
  status: "DRAFT" | "ACTIVE" | "RETIRED";
  validMonths: number;
  note: string | null;
  questions: Question[];
  bands: { tier: Tier; minScore: number; maxScore: number }[];
  portfolios: { tier: Tier; fromYears: number; toYears: number | null; portfolio: Portfolio }[];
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

/** Scores a full set of answers. Refuses a missing, unknown or extra answer. */
export function assess(rules: Rules, answers: Answers) {
  const known = new Set(rules.questions.map((q) => q.code));
  const extra = Object.keys(answers).find((code) => !known.has(code));
  if (extra) throw invalid(`answers.${extra}: There is no such question.`);
  const totals = { CAPACITY: 0, TOLERANCE: 0 };
  for (const q of rules.questions) {
    const option = q.options.find((o) => o.number === answers[q.code]);
    if (!option) throw invalid(answers[q.code] === undefined ? "Answer every question to see your profile." : `answers.${q.code}: There is no such answer.`);
    totals[q.section] += option.points;
  }
  const score = Math.min(totals.CAPACITY, totals.TOLERANCE);
  return { capacityScore: totals.CAPACITY, toleranceScore: totals.TOLERANCE, score, tier: tierFor(rules, score) };
}

export function modelPortfolio(rules: Rules, tier: Tier, years: number): Portfolio {
  const row = rules.portfolios.find((p) => p.tier === tier && years >= p.fromYears && (p.toYears === null || years < p.toYears));
  if (!row) throw new Error(`Risk questionnaire ${rules.version} has no model portfolio for ${tier} at ${years} years.`);
  return row.portfolio;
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
  for (const q of rules.questions) {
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
  const words = (r: { textEn: string; textHi: string | null; textMr: string | null }): Words => ({ en: r.textEn, hi: r.textHi, mr: r.textMr });
  return {
    version,
    status: head.status,
    validMonths: head.validMonths,
    note: head.note,
    // CAPACITY sorts before TOLERANCE; keep that order whatever the database's collation.
    questions: SECTIONS.flatMap((s) =>
      qs.filter((q) => q.section === s).map((q) => ({
        code: q.code,
        section: q.section,
        position: q.position,
        text: words(q),
        options: opts.filter((o) => o.questionId === q.id).map((o) => ({ number: o.number, points: o.points, text: words(o) })),
      })),
    ),
    bands: bands.map(({ tier, minScore, maxScore }) => ({ tier, minScore, maxScore })),
    portfolios: portfolios.map(({ tier, fromYears, toYears, portfolio }) => ({ tier, fromYears, toYears, portfolio })),
  };
}

async function insertRules(tx: Conn, rules: Omit<Rules, "status">, status: Rules["status"], extra: { approvedBy?: string; activatedAt?: Date } = {}) {
  const { version } = rules;
  await tx.insert(riskQuestionnaires).values({ version, status, validMonths: rules.validMonths, note: rules.note, ...extra });
  for (const q of rules.questions) {
    await tx.insert(riskQuestions).values({ version, code: q.code, section: q.section, position: q.position, textEn: q.text.en, textHi: q.text.hi, textMr: q.text.mr });
    const [{ id }] = await tx.select({ id: riskQuestions.id }).from(riskQuestions).where(and(eq(riskQuestions.version, version), eq(riskQuestions.code, q.code)));
    await tx.insert(riskAnswerOptions).values(q.options.map((o) => ({ questionId: id, number: o.number, points: o.points, textEn: o.text.en, textHi: o.text.hi, textMr: o.text.mr })));
  }
  await tx.insert(riskTierBands).values(rules.bands.map((b) => ({ version, ...b })));
  await tx.insert(riskModelPortfolios).values(rules.portfolios.map((p) => ({ version, ...p })));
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
    for (const t of [riskQuestions, riskTierBands, riskModelPortfolios, riskQuestionnaires] as const) await tx.delete(t).where(eq(t.version, version));
  });
}
