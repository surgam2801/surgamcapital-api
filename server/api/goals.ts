import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import { goalPlanLines, investmentGoals, orderBaskets, orders, recurringPlans, riskProfiles, schemes, transactions } from "../../drizzle/schema";
import { sipForTarget } from "../../shared/mf/calc";
import { getScheme } from "../mf/amfi";
import { me, requireAuth, type Identity } from "./auth";
import { istDate } from "./dates";
import { insertId } from "./db";
import type { Deps } from "./deps";
import { assetClass } from "./fundData";
import { ApiError, handle, idParam, invalid, notFound, parse } from "./http";
import { draftProposal } from "./proposal";
import { activeRules, modelPortfolio, rulesOf } from "./riskRules";
import { loadHeld } from "./portfolio";
import { round2 } from "./positions";
import { instalmentAmount } from "./sips";

type GoalRow = typeof investmentGoals.$inferSelect;

const money = z.number().min(0).max(1e11);
const goalInput = z.object({
  name: z.string().trim().min(1, "Give your goal a name.").max(60, "The goal name can be up to 60 characters."),
  targetYear: z.number().int(),
  targetAmount: money.positive("Enter how much the goal needs."),
  requiredMonthlySip: money.optional(),
  goalType: z.string().trim().min(1).max(40).default("OTHER"),
  amountToday: money.positive().optional(),
  inflationPct: z.number().min(0).max(30).default(6),
  returnPct: z.number().min(0).max(30).default(12),
});

/** Saved amount and monthly SIP come from units and SIPs linked to the goal, never from the app. */
async function views(deps: Deps, id: Identity, rows: GoalRow[]) {
  if (!rows.length) return [];
  const held = await loadHeld(deps, [{ investorId: id.investorId, name: "", relationship: null, self: true }]);
  const sips = await deps.db
    .select()
    .from(recurringPlans)
    .where(and(eq(recurringPlans.investorId, id.investorId), eq(recurringPlans.status, "ACTIVE"), eq(recurringPlans.planType, "SIP"), inArray(recurringPlans.goalId, rows.map((g) => g.id))));
  return rows.map((g) => {
    const saved = held.reduce((sum, h) => sum + h.position.lots.filter((l) => l.goalId === g.id).reduce((n, l) => n + l.units * h.nav, 0), 0);
    return {
      id: String(g.id),
      name: g.name,
      goalType: g.kind,
      targetYear: g.targetYear ?? g.createdAt.getUTCFullYear() + g.years,
      targetAmount: Number(g.targetAmount ?? g.targetToday),
      savedAmount: round2(saved),
      monthlySip: sips.filter((p) => p.goalId === g.id).reduce((n, p) => n + instalmentAmount(p, istDate(p.nextRunDate)), 0),
      requiredMonthlySip: Number(g.requiredMonthlySip ?? 0),
      targetToday: Number(g.targetToday),
      years: g.years,
      inflationPct: Number(g.inflationPct),
      returnPct: Number(g.returnPct),
    };
  });
}

async function create(deps: Deps, id: Identity, input: z.infer<typeof goalInput>) {
  const year = Number(istDate(deps.now()).slice(0, 4));
  const years = input.targetYear - year;
  if (years < 1 || years > 60) throw invalid("Choose a target year from next year onwards.");
  const required = input.requiredMonthlySip ?? Math.ceil(sipForTarget(input.targetAmount, input.returnPct, years));
  const today = input.amountToday ?? input.targetAmount / Math.pow(1 + input.inflationPct / 100, years);
  const goalId = insertId(
    await deps.db.insert(investmentGoals).values({
      investorId: id.investorId,
      name: input.name,
      kind: input.goalType,
      targetToday: today.toFixed(2),
      years,
      inflationPct: input.inflationPct.toFixed(2),
      returnPct: input.returnPct.toFixed(2),
      targetYear: input.targetYear,
      targetAmount: input.targetAmount.toFixed(2),
      requiredMonthlySip: required.toFixed(2),
    }).returning({ id: investmentGoals.id }),
  );
  const rows = await deps.db.select().from(investmentGoals).where(eq(investmentGoals.id, goalId));
  return (await views(deps, id, rows))[0];
}

/** The funds an advisor chose for this goal. Empty until they do: we never pick funds ourselves. */
async function plan(deps: Deps, id: Identity, goalId: number) {
  const [goal] = await deps.db.select({ id: investmentGoals.id }).from(investmentGoals).where(and(eq(investmentGoals.id, goalId), eq(investmentGoals.investorId, id.investorId)));
  if (!goal) throw notFound("That goal");
  const rows = await deps.db
    .select({ line: goalPlanLines, scheme: schemes })
    .from(goalPlanLines)
    .innerJoin(schemes, eq(schemes.id, goalPlanLines.schemeId))
    .where(and(eq(goalPlanLines.goalId, goalId), isNull(goalPlanLines.validTo)))
    .orderBy(asc(goalPlanLines.id));
  return Promise.all(
    rows.map(async ({ line, scheme }) => {
      const live = await getScheme(scheme.amfiCode);
      return { schemeId: scheme.amfiCode, schemeName: scheme.schemeName, assetClass: live ? assetClass(live) : "Other", share: Number(line.sharePct) / 100 };
    }),
  );
}

/**
 * The draft for a goal: model portfolio, category mix, SIP range and risk checks, from the investor's
 * newest risk profile. It names no fund: the advisor picks those (see plan). Computed on each request,
 * so it follows the goal, the money already saved and the profile.
 */
async function proposal(deps: Deps, id: Identity, goalId: number) {
  const rows = await deps.db.select().from(investmentGoals).where(and(eq(investmentGoals.id, goalId), eq(investmentGoals.investorId, id.investorId)));
  if (!rows.length) throw notFound("That goal");
  const [profile] = await deps.db.select().from(riskProfiles).where(eq(riskProfiles.investorId, id.investorId)).orderBy(desc(riskProfiles.id)).limit(1);
  if (!profile) throw new ApiError(409, "RISK_PROFILE_NEEDED", "Answer the risk questionnaire first, so we know which mix suits you.");
  const [goal] = await views(deps, id, rows);
  const rules = await rulesOf(deps.db, profile.version);
  const years = Math.max(0, goal.targetYear - Number(istDate(deps.now()).slice(0, 4)));
  const portfolio = modelPortfolio(rules, profile.tier, years, profile.composure);
  // Mixes and limits belong to the version the profile was saved under; a version from before proposals
  // borrows the ones in use now.
  const mix = rules.proposal ?? (await activeRules(deps.db)).proposal;
  if (!mix) throw new ApiError(503, "NOT_AVAILABLE", "Goal proposals are not available right now. Please try again later.");
  const expired = profile.expiresAt <= deps.now();
  return {
    goalId: goal.id,
    goalName: goal.name,
    years,
    targetAmount: goal.targetAmount,
    savedAmount: goal.savedAmount,
    tier: profile.tier,
    composure: profile.composure,
    ...draftProposal({ rules: mix, portfolio, tier: profile.tier, composure: profile.composure, years, targetAmount: goal.targetAmount, savedAmount: goal.savedAmount }),
    // Why an advisor should speak to the investor before anything is bought.
    talkFirst: [...(profile.sayDoGap ? ["SAY_DO_GAP"] : []), ...(expired ? ["PROFILE_EXPIRED"] : [])],
    note: "A draft for discussion with your advisor, who picks the funds from Surgam's approved list. Expected returns are assumptions, not promises. Mutual fund investments are subject to market risks; read all scheme-related documents carefully.",
  };
}

/** Removes the goal. Money invested for it stays invested, just no longer linked to a goal. */
async function remove(deps: Deps, id: Identity, goalId: number) {
  const [goal] = await deps.db.select({ id: investmentGoals.id }).from(investmentGoals).where(and(eq(investmentGoals.id, goalId), eq(investmentGoals.investorId, id.investorId)));
  if (!goal) throw notFound("That goal");
  await deps.db.transaction(async (tx) => {
    for (const table of [orderBaskets, orders, recurringPlans, transactions]) await tx.update(table).set({ goalId: null }).where(eq(table.goalId, goalId));
    await tx.delete(goalPlanLines).where(eq(goalPlanLines.goalId, goalId));
    await tx.delete(investmentGoals).where(eq(investmentGoals.id, goalId));
  });
  return { deleted: true };
}

export function goalsRouter(deps: Deps): Router {
  const r = Router();
  r.use(requireAuth(deps));
  r.get("/", handle(async (req) => views(deps, me(req), await deps.db.select().from(investmentGoals).where(eq(investmentGoals.investorId, me(req).investorId)).orderBy(asc(investmentGoals.id)))));
  r.post("/", handle(async (req) => create(deps, me(req), parse(goalInput, req.body)), 201));
  r.delete("/:id", handle(async (req) => remove(deps, me(req), idParam(req, "That goal"))));
  r.get("/:id/plan", handle(async (req) => plan(deps, me(req), idParam(req, "That goal"))));
  r.get("/:id/proposal", handle(async (req) => proposal(deps, me(req), idParam(req, "That goal"))));
  return r;
}
