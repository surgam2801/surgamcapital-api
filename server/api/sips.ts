import { and, asc, desc, eq, inArray, lte } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import { mandates, payments, recurringPlans, schemes, sipInstalments } from "../../drizzle/schema";
import { audit } from "./audit";
import { me, requireAuth, type Identity } from "./auth";
import { capabilitiesOf } from "./capabilities";
import { addMonths, daysBetween, isRealDate, istDate, istMidnight, nextSipDate } from "./dates";
import { affected, insertId, isDuplicate } from "./db";
import type { Deps } from "./deps";
import { ApiError, handle, idParam, invalid, notFound, parse } from "./http";
import { startPayment } from "./settlement";

type Plan = typeof recurringPlans.$inferSelect;
type Instalment = typeof sipInstalments.$inferSelect;
type Row = { plan: Plan; scheme: typeof schemes.$inferSelect; mandateStatus: string | null };

/** The instalment on `dueOn`, raised once for each full year since the SIP began. */
export function instalmentAmount(plan: { amount: string; stepUpPct: string | null; startDate: string | null }, dueOn: string): number {
  let years = 0;
  if (plan.startDate) while (addMonths(plan.startDate, (years + 1) * 12) <= dueOn) years++;
  return Math.round(Number(plan.amount) * Math.pow(1 + Number(plan.stepUpPct ?? 0) / 100, years));
}

async function load(deps: Deps, investorId: number, planId?: number): Promise<Row[]> {
  return deps.db
    .select({ plan: recurringPlans, scheme: schemes, mandateStatus: mandates.status })
    .from(recurringPlans)
    .innerJoin(schemes, eq(schemes.id, recurringPlans.schemeId))
    .leftJoin(mandates, eq(mandates.id, recurringPlans.mandateId))
    .where(and(eq(recurringPlans.investorId, investorId), eq(recurringPlans.planType, "SIP"), planId ? eq(recurringPlans.id, planId) : undefined))
    .orderBy(desc(recurringPlans.id));
}

function view(r: Row, instalments: Instalment[]) {
  const next = istDate(r.plan.nextRunDate);
  return {
    id: String(r.plan.id),
    schemeId: r.scheme.amfiCode,
    schemeName: r.scheme.schemeName,
    goalId: r.plan.goalId ? String(r.plan.goalId) : null,
    amount: instalmentAmount(r.plan, next),
    sipDay: r.plan.executionDay,
    annualStepUpPercent: Number(r.plan.stepUpPct ?? 0),
    startDate: r.plan.startDate,
    nextInstalment: r.plan.status === "STOPPED" ? null : next,
    pausedUntil: r.plan.pausedUntil,
    paidInstalments: instalments.filter((i) => ["PAID", "SUBMITTED", "ALLOTTED"].includes(i.status)).length,
    totalInstalments: null, // SIPs run until the investor stops them
    status: r.plan.status,
    mandateStatus: r.mandateStatus,
  };
}

async function list(deps: Deps, id: Identity, status?: Plan["status"]) {
  const rows = await load(deps, id.investorId);
  const done = rows.length ? await deps.db.select().from(sipInstalments).where(inArray(sipInstalments.planId, rows.map((r) => r.plan.id))) : [];
  const items = rows.map((r) => view(r, done.filter((i) => i.planId === r.plan.id)));
  const running = items.filter((i) => i.status === "ACTIVE");
  return { monthlyTotal: running.reduce((sum, i) => sum + i.amount, 0), runningCount: running.length, capabilities: capabilitiesOf(deps).sip, items: status ? items.filter((i) => i.status === status) : items };
}

async function one(deps: Deps, id: Identity, planId: number) {
  const [row] = await load(deps, id.investorId, planId);
  if (!row) throw notFound("That SIP");
  const done = await deps.db.select().from(sipInstalments).where(eq(sipInstalments.planId, planId)).orderBy(desc(sipInstalments.dueOn));
  return { ...view(row, done), capabilities: capabilitiesOf(deps).sip, instalments: done.map((i) => ({ number: i.instalmentNo, dueOn: i.dueOn, amount: Number(i.amount), status: i.status, failureReason: i.failureReason })) };
}

async function change(deps: Deps, id: Identity, planId: number, action: string, from: Plan["status"][], set: (p: Plan) => Partial<Plan>) {
  const [row] = await load(deps, id.investorId, planId);
  if (!row) throw notFound("That SIP");
  const refused = () => new ApiError(409, "INVALID_STATE", row.plan.status === "STOPPED" ? "This SIP has been stopped. Start a new one to invest again." : "This SIP cannot be changed that way right now.");
  if (!from.includes(row.plan.status)) throw refused();
  const res = await deps.db.update(recurringPlans).set(set(row.plan)).where(and(eq(recurringPlans.id, planId), eq(recurringPlans.status, row.plan.status)));
  if (affected(res) !== 1) throw refused();
  await audit(deps.db, id, action, "recurring_plans", planId);
  return one(deps, id, planId);
}

// ---------------------------------------------------------------------------
// Daily run
// ---------------------------------------------------------------------------

/** An instalment found later than this is skipped, so an outage never causes surprise debits. */
const LATE_DAYS = 5;

/** Collects every instalment due today or earlier. Running it again the same day changes nothing. */
export async function runDueSips(deps: Deps): Promise<void> {
  const today = istDate(deps.now());
  const due = await deps.db
    .select()
    .from(recurringPlans)
    .where(and(eq(recurringPlans.planType, "SIP"), inArray(recurringPlans.status, ["ACTIVE", "PAUSED"]), lte(recurringPlans.nextRunDate, istMidnight(today))))
    .orderBy(asc(recurringPlans.id))
    .limit(1000);
  for (const plan of due) {
    try {
      let current: Plan | null = plan;
      while (current && istDate(current.nextRunDate) <= today) current = await runInstalment(deps, current, today);
    } catch (err) {
      console.error(`[api/v1] SIP ${plan.id} run failed: ${(err as Error).message}`);
    }
  }
}

/** Handles one due date and returns the plan with its next one, or null when there is no more to do. */
async function runInstalment(deps: Deps, plan: Plan, today: string): Promise<Plan | null> {
  const dueOn = istDate(plan.nextRunDate);
  const number = `SC-SIP-${plan.id}-${dueOn.replace(/-/g, "")}`;
  const collect = deps.db.transaction(async (tx) => {
    // Read again under a lock: the investor may have paused or stopped it a moment ago.
    const [p] = await tx.select().from(recurringPlans).where(eq(recurringPlans.id, plan.id)).for("update");
    if (p.status === "STOPPED" || istDate(p.nextRunDate) !== dueOn) return null;
    const paused = p.status === "PAUSED" && (!p.pausedUntil || p.pausedUntil > dueOn);
    const [mandate] = p.mandateId ? await tx.select().from(mandates).where(eq(mandates.id, p.mandateId)) : [];
    const amount = instalmentAmount(p, dueOn);
    const earlier = await tx.select({ id: sipInstalments.id }).from(sipInstalments).where(eq(sipInstalments.planId, p.id));

    let status: "DUE" | "SKIPPED" | "FAILED" = "DUE";
    let failureReason: string | null = null;
    if (paused) [status, failureReason] = ["SKIPPED", "The SIP was paused."];
    else if (daysBetween(dueOn, today) > LATE_DAYS) [status, failureReason] = ["SKIPPED", "This instalment could not be collected on time."];
    else if (mandate?.status !== "ACTIVE") [status, failureReason] = ["FAILED", "The bank mandate is not active."];
    else if (amount > Number(mandate.maxAmount)) [status, failureReason] = ["FAILED", "The instalment is above the mandate limit."];

    const instalmentId = insertId(
      await tx.insert(sipInstalments).values({ planId: p.id, investorId: p.investorId, orderNumber: number, instalmentNo: earlier.length + 1, dueOn, amount: amount.toFixed(2), status, failureReason }).returning({ id: sipInstalments.id }),
    );
    const resumed = p.status === "PAUSED" && !paused ? { status: "ACTIVE" as const, pausedUntil: null } : {};
    await tx.update(recurringPlans).set({ nextRunDate: istMidnight(nextSipDate(p.executionDay, dueOn)), ...resumed }).where(eq(recurringPlans.id, p.id));
    if (status !== "DUE") return null;
    return insertId(
      await tx.insert(payments).values({
        reference: `${number}-PAY`,
        investorId: p.investorId,
        sipInstalmentId: instalmentId,
        bankAccountId: mandate!.bankAccountId,
        mandateId: mandate!.id,
        method: "MANDATE",
        amount: amount.toFixed(2),
      }).returning({ id: payments.id }),
    );
  });
  const paymentId = await collect.catch((err) => {
    if (isDuplicate(err)) return null; // another server ran it first
    throw err;
  });
  if (paymentId) await startPayment(deps, paymentId);
  const [next] = await deps.db.select().from(recurringPlans).where(eq(recurringPlans.id, plan.id));
  return next && next.status !== "STOPPED" && istDate(next.nextRunDate) !== dueOn ? next : null;
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

const pauseInput = z.object({
  until: z.string().refine(isRealDate, "Choose a date to restart the SIP.").optional(),
  instalments: z.number().int().min(1).max(12, "You can skip up to 12 instalments.").optional(),
});

export function sipsRouter(deps: Deps): Router {
  const r = Router();
  r.use(requireAuth(deps));
  const planId = (req: Parameters<typeof idParam>[0]) => idParam(req, "That SIP");
  r.get("/", handle(async (req) => list(deps, me(req), parse(z.object({ status: z.enum(["ACTIVE", "PAUSED", "STOPPED"]).optional() }), req.query).status)));
  r.get("/:id", handle(async (req) => one(deps, me(req), planId(req))));
  r.post("/:id/pause", handle(async (req) => {
    const b = parse(pauseInput, req.body);
    const today = istDate(deps.now());
    const can = capabilitiesOf(deps).sip;
    if (b.until !== undefined && !can.pauseUntilDate) throw invalid("Choose how many instalments to skip.");
    if (b.instalments !== undefined && !can.pauseByCount) throw invalid("Choose a restart date.");
    if ((b.until === undefined) === (b.instalments === undefined)) throw invalid("Choose a restart date or a number of instalments to skip.");
    if (b.until && (b.until <= today || b.until > addMonths(today, 12))) throw invalid("Choose a restart date within the next 12 months.");
    return change(deps, me(req), planId(req), "SIP_PAUSED", ["ACTIVE", "PAUSED"], (p) => ({ status: "PAUSED", pausedUntil: b.until ?? addMonths(istDate(p.nextRunDate), b.instalments!) }));
  }));
  r.post("/:id/resume", handle(async (req) => {
    if (!capabilitiesOf(deps).sip.resume) throw new ApiError(409, "NOT_AVAILABLE", "A paused SIP restarts by itself. It cannot be restarted early.");
    // Restarts from the next date that is still ahead, never with a debit today.
    return change(deps, me(req), planId(req), "SIP_RESUMED", ["PAUSED"], (p) => ({ status: "ACTIVE", pausedUntil: null, nextRunDate: istMidnight(nextSipDate(p.executionDay, istDate(deps.now()))) }));
  }));
  r.post("/:id/stop", handle(async (req) => {
    const { reason } = parse(z.object({ reason: z.string().trim().max(255).optional() }), req.body);
    return change(deps, me(req), planId(req), "SIP_STOPPED", ["ACTIVE", "PAUSED"], () => ({ status: "STOPPED", stoppedAt: deps.now(), stopReason: reason ?? null, pausedUntil: null }));
  }));
  return r;
}
