import { and, eq, inArray, isNull, lt, or } from "drizzle-orm";
import { jobLocks, otpChallenges, rateLimits, refreshTokens, userSessions } from "../../drizzle/schema";
import { ensureLoaded } from "../mf/amfi";
import { affected } from "./db";
import type { Deps } from "./deps";
import { refreshReturns } from "./funds";
import { refreshReviews } from "./kyc";
import { bseFor } from "./providers/bse";
import { pollOrders, pollPayments, submitQueued } from "./settlement";
import { refreshLiveDraft } from "./shelf";
import { runDueSips } from "./sips";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Removes codes, counters and sessions that can no longer be used. Business records stay. */
export async function cleanUp(deps: Deps): Promise<void> {
  const now = deps.now();
  const dayAgo = new Date(now.getTime() - DAY_MS);
  await deps.db.delete(rateLimits).where(lt(rateLimits.expiresAt, now));
  // Order codes are kept: each one is the proof behind an order.
  await deps.db.delete(otpChallenges).where(and(lt(otpChallenges.expiresAt, dayAgo), or(inArray(otpChallenges.purpose, ["REGISTRATION", "LOGIN", "PASSWORD_RESET"]), isNull(otpChallenges.consumedAt))));
  await deps.db.delete(refreshTokens).where(lt(refreshTokens.expiresAt, dayAgo));
  await deps.db.delete(userSessions).where(lt(userSessions.expiresAt, new Date(now.getTime() - 90 * DAY_MS)));
}

/** True for one server at a time. The lock ends by itself if that server dies. */
async function acquire(deps: Deps, name: string, ms: number): Promise<boolean> {
  const now = deps.now();
  await deps.db.insert(jobLocks).values({ name, lockedUntil: new Date(0 + DAY_MS) }).onConflictDoNothing();
  const res = await deps.db.update(jobLocks).set({ lockedUntil: new Date(now.getTime() + ms) }).where(and(eq(jobLocks.name, name), lt(jobLocks.lockedUntil, now)));
  return affected(res) === 1;
}

/** Every step can run twice without harm, so a crash half way is fixed by the next run. */
export async function runJobs(deps: Deps): Promise<void> {
  const steps: [string, () => Promise<unknown>][] = [
    ["fund list", ensureLoaded],
    ["KYC reviews", () => refreshReviews(deps)],
    ["SIP instalments", () => runDueSips(deps)],
    ["payments", () => pollPayments(deps)],
    ["send orders", () => submitQueued(deps)],
    ["check orders", () => pollOrders(deps)],
    ["clean up", () => cleanUp(deps)],
  ];
  for (const [name, step] of steps) {
    try {
      await step();
    } catch (err) {
      console.error(`[api/v1] job "${name}" failed: ${(err as Error).message}`);
    }
  }
}

/** Logs in to BSE, so a wrong password, address or clock shows up in the logs within minutes. */
export async function pingBse(deps: Deps): Promise<void> {
  const bse = bseFor(deps);
  if (!bse) return;
  const r = await bse.ping("ORDER");
  console.log(`[api/v1] BSE login ok, order session valid until ${r.expiresAt.toISOString()}`);
}

/**
 * Runs `work` once, unless another server is running it. False when it was skipped. Errors are logged;
 * with `rethrow` they are also thrown, so a caller that is watched (a Lambda on a schedule) shows as failed.
 */
export async function runLocked(deps: Deps, name: string, work: () => Promise<void>, lockMs = 10 * 60_000, rethrow = false): Promise<boolean> {
  try {
    if (!(await acquire(deps, name, lockMs))) return false;
    await work();
    await deps.db.update(jobLocks).set({ lockedUntil: new Date(deps.now().getTime() - 2000) }).where(eq(jobLocks.name, name));
  } catch (err) {
    console.error(`[api/v1] background work "${name}" failed: ${(err as Error).message}`);
    if (rethrow) throw err;
  }
  return true;
}

/** The background work, by name. A server repeats each on a timer; on AWS a schedule calls the Lambda. */
export const JOBS = {
  main: { lockMs: 10 * 60_000, run: (deps: Deps) => runJobs(deps) },
  returns: { lockMs: 10 * 60_000, run: (deps: Deps) => refreshReturns(deps) },
  // A run can take many minutes; it only works once a week, so looking once an hour is enough.
  "fund-scores": { lockMs: 60 * 60_000, run: (deps: Deps) => refreshLiveDraft(deps) },
  "bse-ping": { lockMs: 10 * 60_000, run: (deps: Deps) => pingBse(deps) },
} as const;
export type JobName = keyof typeof JOBS;

/** Runs `work` again and again, on one server at a time. Returns a function that stops it. */
function repeat(deps: Deps, name: string, everyMs: number, work: () => Promise<void>, lockMs = 10 * 60_000): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await runLocked(deps, name, work, lockMs);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void tick(), everyMs);
  timer.unref();
  void tick();
  return () => clearInterval(timer);
}

export function startJobs(deps: Deps): () => void {
  // Returns have their own loop: a slow history service must not delay anybody's order.
  // Once a minute at most, because that service is free and public.
  const every = deps.config.jobIntervalMs;
  const stops = [
    repeat(deps, "main", every, () => runJobs(deps)),
    repeat(deps, "returns", Math.max(every, 60_000), () => refreshReturns(deps)),
    // Looks once an hour, and works once a week. A run can take many minutes.
    repeat(deps, "fund scores", 60 * 60_000, () => refreshLiveDraft(deps), 60 * 60_000),
    // Does nothing while BSE_ENABLED is not "true". The session lasts an hour, so every 30 minutes is enough.
    repeat(deps, "bse ping", 30 * 60_000, () => pingBse(deps)),
  ];
  return () => stops.forEach((stop) => stop());
}
