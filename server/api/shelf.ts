// The approved shelf: the only funds a recommendation may use. Scoring makes a draft; a person signs
// it off, and the approval lasts one quarter.
import { and, asc, desc, eq, like } from "drizzle-orm";
import { Router } from "express";
import { fundFacts, fundScores, shelfReviews } from "../../drizzle/schema";
import { getScheme } from "../mf/amfi";
import { requireAuth } from "./auth";
import { addMonths, isRealDate, istDate } from "./dates";
import { affected, insertId } from "./db";
import type { Deps } from "./deps";
import { byCategory, categoryKey, concerns, coverage, FACTORS, LABEL, modelFor, scoreFunds, splitFailures, type Fund, type Measure, type Scored } from "./fundScore";
import { handle } from "./http";
import { FACT_KEYS, LIVE_SOURCE, liveFunds } from "./liveFunds";

type Context = Pick<Deps, "db" | "now">;
const round2 = (n: number) => Math.round(n * 100) / 100;

/** A wrong code would put the wrong fund on the shelf, so each one is checked against AMFI's list. */
async function checkCodes(funds: Fund[]) {
  for (const f of funds) {
    if (!f.amfiCode) continue;
    const scheme = await getScheme(f.amfiCode);
    if (!scheme) throw new Error(`${f.name}: AMFI has no open Regular Growth fund with code ${f.amfiCode}.`);
    if (categoryKey(scheme.subCategory) !== categoryKey(f.category)) throw new Error(`${f.name}: code ${f.amfiCode} is ${scheme.name}, in ${scheme.subCategory}, not ${f.category}.`);
    // AMFI has a "Sectoral Fund" category for equity and another one for debt.
    const other = { EQUITY: "Debt", DEBT: "Equity" }[modelFor(f.category) ?? "EQUITY"];
    if (scheme.category === other) throw new Error(`${f.name}: this is ${other === "Debt" ? "a debt" : "an equity"} fund, so it cannot be scored as ${f.category}.`);
  }
}

/** Scores the funds and keeps every result, also of those that failed, as a draft. */
export async function draftShelf(ctx: Context, funds: Fund[], sourceName: string): Promise<{ reviewId: number; scored: Scored[] }> {
  await checkCodes(funds);
  const scored = scoreFunds(funds);
  const reviewId = await ctx.db.transaction(async (tx) => {
    const id = insertId(await tx.insert(shelfReviews).values({ sourceName: sourceName.slice(0, 255), createdAt: ctx.now() }));
    await tx.insert(fundScores).values(
      scored.map(({ name, category, amfiCode, model, percentiles, failures, score, rank, onShelf, ...measures }) => ({
        reviewId: id,
        amfiCode,
        fundName: name.slice(0, 255),
        category: category.slice(0, 64),
        model,
        measuresJson: measures,
        percentilesJson: Object.fromEntries(Object.entries(percentiles).map(([k, v]) => [k, round2(v)])),
        failuresJson: failures,
        score: score === null ? null : score.toFixed(2),
        categoryRank: rank,
        onShelf,
      })),
    );
    return id;
  });
  return { reviewId, scored };
}

const REFRESH_MS = 7 * 24 * 60 * 60 * 1000;

/** Background job: a new draft from live data every week. Only a person can sign one off. */
export async function refreshLiveDraft(ctx: Context): Promise<void> {
  const [last] = await ctx.db.select({ at: shelfReviews.createdAt }).from(shelfReviews).where(like(shelfReviews.sourceName, `${LIVE_SOURCE}%`)).orderBy(desc(shelfReviews.id)).limit(1);
  if (last && ctx.now().getTime() - last.at.getTime() < REFRESH_MS) return;
  const { funds, sourceName } = await liveFunds(ctx);
  const { reviewId } = await draftShelf(ctx, funds, sourceName);
  console.log(`[api/v1] scored ${funds.length} funds from live data: draft ${reviewId}`);
}

/** Saves the numbers that have no live source. `asOf` is the day they were true, not today. */
export async function importFacts(ctx: Context, funds: Fund[], sourceName: string, asOf: string): Promise<number> {
  if (!isRealDate(asOf) || asOf > istDate(ctx.now())) throw new Error("Give the date of the numbers as YYYY-MM-DD, not in the future.");
  const uncoded = funds.filter((f) => !f.amfiCode).map((f) => f.name);
  if (uncoded.length) throw new Error(`These funds need an AMFI code: ${uncoded.join(", ")}.`);
  await checkCodes(funds);
  await ctx.db.transaction(async (tx) => {
    for (const f of funds) {
      const row = { factsJson: Object.fromEntries(FACT_KEYS.filter((k) => f[k] !== null).map((k) => [k, f[k]])), sourceName: sourceName.slice(0, 255), asOf };
      await tx.insert(fundFacts).values({ amfiCode: f.amfiCode!, ...row }).onDuplicateKeyUpdate({ set: row });
    }
  });
  return funds.length;
}

/** Signs off a draft. It replaces the shelf in use and lasts three months. */
export async function approveShelf(ctx: Context, reviewId: number, approvedBy: string): Promise<{ validTo: string; funds: number }> {
  if (approvedBy.trim().length < 3) throw new Error("Give the name of the person who signs off.");
  const funds = await ctx.db.select().from(fundScores).where(and(eq(fundScores.reviewId, reviewId), eq(fundScores.onShelf, true)));
  if (!funds.length) throw new Error(`Draft ${reviewId} does not exist or has no fund on its shelf.`);
  const unknown = funds.filter((f) => !f.amfiCode).map((f) => f.fundName);
  if (unknown.length) throw new Error(`These funds need an AMFI code before they can be recommended: ${unknown.join(", ")}.`);
  const validTo = addMonths(istDate(ctx.now()), 3);
  const done = await ctx.db
    .update(shelfReviews)
    .set({ status: "APPROVED", approvedBy: approvedBy.trim().slice(0, 255), approvedAt: ctx.now(), validTo })
    .where(and(eq(shelfReviews.id, reviewId), eq(shelfReviews.status, "DRAFT")));
  if (affected(done) !== 1) throw new Error(`Draft ${reviewId} is already approved.`);
  return { validTo, funds: funds.length };
}

export type ShelfFund = { amfiCode: string; fundName: string; category: string; rank: number; score: number };

/**
 * The funds that may be recommended now. Empty when nothing is approved or the approval has run
 * out: callers must then recommend nothing, not fall back to another list.
 */
export async function approvedShelf(ctx: Context): Promise<ShelfFund[]> {
  const [review] = await ctx.db.select().from(shelfReviews).where(eq(shelfReviews.status, "APPROVED")).orderBy(desc(shelfReviews.approvedAt), desc(shelfReviews.id)).limit(1);
  if (!review?.validTo || review.validTo < istDate(ctx.now())) return [];
  const rows = await ctx.db.select().from(fundScores).where(and(eq(fundScores.reviewId, review.id), eq(fundScores.onShelf, true))).orderBy(asc(fundScores.category), asc(fundScores.categoryRank));
  return rows.map((f) => ({ amfiCode: f.amfiCode!, fundName: f.fundName, category: f.category, rank: f.categoryRank!, score: Number(f.score) }));
}

/** The newest scoring run, approved or not, with every fund and how its score was made. */
async function latestReview(ctx: Context) {
  const [review] = await ctx.db.select().from(shelfReviews).orderBy(desc(shelfReviews.id)).limit(1);
  if (!review) return { review: null };
  const rows = await ctx.db.select().from(fundScores).where(eq(fundScores.reviewId, review.id)).orderBy(asc(fundScores.id));
  const funds = rows.map((f) => {
    const percentiles = f.percentilesJson as Scored["percentiles"];
    const measures = f.measuresJson as Fund;
    return {
      name: f.fundName,
      category: f.category,
      styleDrift: measures.styleDrift,
      score: f.score === null ? null : Number(f.score),
      rank: f.categoryRank,
      onShelf: f.onShelf,
      failures: f.failuresJson as string[],
      coverage: coverage(f.model, percentiles),
      factors: Object.entries(FACTORS[f.model]).map(([key, { weight }]) => {
        const value = measures[key as Measure];
        return { name: LABEL[key as Measure], weight, value: value === null ? null : round2(value), percentile: percentiles[key as Measure] ?? null };
      }),
    };
  });
  return {
    review: {
      id: review.id,
      sourceName: review.sourceName,
      status: review.status,
      scoredAt: review.createdAt.toISOString(),
      approvedBy: review.approvedBy,
      validTo: review.validTo,
      categories: byCategory(funds).map((c) => ({ ...c, funds: c.funds.map((f) => ({ ...f, ...splitFailures(f.failures) })) })),
      concerns: concerns(funds),
    },
  };
}

/** Local development only (see index.ts): investors must not see scores nobody has signed off. */
export function fundReviewRouter(deps: Deps): Router {
  const r = Router();
  r.use(requireAuth(deps));
  r.get("/", handle(() => latestReview(deps)));
  return r;
}
