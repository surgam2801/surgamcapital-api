import { asc, desc, eq } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import { investmentGoals, riskProfiles } from "../../drizzle/schema";
import { audit } from "./audit";
import { me, requireAuth, type Identity } from "./auth";
import { addMonths, istDate, istMidnight } from "./dates";
import type { Deps } from "./deps";
import { handle, parse } from "./http";

// Change this when a question, an answer or the scoring changes, so old profiles can be told apart.
const QUESTIONNAIRE_VERSION = 1;
const VALID_MONTHS = 12;

// Each answer is 1 to 4. Higher means the investor can take more risk.
const score = z.number().int().min(1).max(4);
const capacityAnswers = z.strictObject({ age: score, incomeStability: score, dependants: score, emergencyFund: score, emiShare: score, netWorthShare: score });
const toleranceAnswers = z.strictObject({ experience: score, marketFall: score, tradeOff: score, lossPeriod: score, objective: score, swings: score });
const input = z.object({ answers: z.strictObject({ ...capacityAnswers.shape, ...toleranceAnswers.shape }) });
export type Answers = z.infer<typeof input>["answers"];

export type Tier = (typeof riskProfiles.$inferSelect)["tier"];
export type Horizon = "UNDER_3" | "FROM_3_TO_5" | "FROM_5_TO_7" | "FROM_7";
export type ModelPortfolio = "SHORT_TERM_GOAL" | "RETIREE" | "GROWTH_LITE" | "GROWTH";

/** Splits the possible scores, 6 to 24, into four near-equal bands. */
export const tierFor = (total: number): Tier => (total <= 10 ? "CONSERVATIVE" : total <= 15 ? "MODERATE" : total <= 19 ? "MODERATELY_AGGRESSIVE" : "AGGRESSIVE");

/** Being able to afford a loss and being able to stomach it are separate; the lower one decides. */
export function assess(answers: Answers) {
  const sum = (keys: string[]) => keys.reduce((n, k) => n + answers[k as keyof Answers], 0);
  const capacityScore = sum(Object.keys(capacityAnswers.shape));
  const toleranceScore = sum(Object.keys(toleranceAnswers.shape));
  const lower = Math.min(capacityScore, toleranceScore);
  return { capacityScore, toleranceScore, score: lower, tier: tierFor(lower) };
}

export const horizonFor = (years: number): Horizon => (years < 3 ? "UNDER_3" : years < 5 ? "FROM_3_TO_5" : years < 7 ? "FROM_5_TO_7" : "FROM_7");

const LONGER: Record<Tier, Record<"FROM_5_TO_7" | "FROM_7", ModelPortfolio>> = {
  CONSERVATIVE: { FROM_5_TO_7: "RETIREE", FROM_7: "RETIREE" },
  MODERATE: { FROM_5_TO_7: "GROWTH_LITE", FROM_7: "GROWTH" },
  // The source table has no row for this tier. It gets the more careful of its two neighbours.
  MODERATELY_AGGRESSIVE: { FROM_5_TO_7: "GROWTH_LITE", FROM_7: "GROWTH" },
  AGGRESSIVE: { FROM_5_TO_7: "GROWTH", FROM_7: "GROWTH" },
};

export function modelPortfolio(tier: Tier, years: number): ModelPortfolio {
  const horizon = horizonFor(years);
  if (horizon === "UNDER_3") return "SHORT_TERM_GOAL"; // whatever the risk score
  if (horizon === "FROM_3_TO_5") return "RETIREE";
  return LONGER[tier][horizon];
}

async function current(deps: Deps, id: Identity) {
  const [row] = await deps.db.select().from(riskProfiles).where(eq(riskProfiles.investorId, id.investorId)).orderBy(desc(riskProfiles.id)).limit(1);
  if (!row) return { profile: null };
  const goals = await deps.db.select().from(investmentGoals).where(eq(investmentGoals.investorId, id.investorId)).orderBy(asc(investmentGoals.id));
  const year = Number(istDate(deps.now()).slice(0, 4));
  return {
    profile: {
      tier: row.tier,
      capacity: { score: row.capacityScore, tier: tierFor(row.capacityScore) },
      tolerance: { score: row.toleranceScore, tier: tierFor(row.toleranceScore) },
      assessedAt: row.createdAt.toISOString(),
      validUntil: istDate(row.expiresAt),
      expired: row.expiresAt <= deps.now(),
      goals: goals.map((g) => {
        const years = (g.targetYear ?? g.createdAt.getUTCFullYear() + g.years) - year;
        return { goalId: String(g.id), name: g.name, years: Math.max(0, years), horizon: horizonFor(years), modelPortfolio: modelPortfolio(row.tier, years) };
      }),
    },
  };
}

async function save(deps: Deps, id: Identity, answers: Answers) {
  const result = assess(answers);
  const now = deps.now();
  await deps.db.transaction(async (tx) => {
    await tx.insert(riskProfiles).values({
      investorId: id.investorId,
      ...result,
      responsesJson: answers,
      version: QUESTIONNAIRE_VERSION,
      expiresAt: istMidnight(addMonths(istDate(now), VALID_MONTHS)),
      createdAt: now,
    });
    await audit(tx, id, "RISK_PROFILE_SAVED", "risk_profiles", id.investorId, { ...result, answers });
  });
  return current(deps, id);
}

export function riskProfileRouter(deps: Deps): Router {
  const r = Router();
  r.use(requireAuth(deps));
  r.get("/", handle((req) => current(deps, me(req))));
  r.post("/", handle((req) => save(deps, me(req), parse(input, req.body).answers), 201));
  return r;
}
