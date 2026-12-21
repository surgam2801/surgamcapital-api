import { eq, sql } from "drizzle-orm";
import { rateLimits } from "../../drizzle/schema";
import { keyedHash } from "./crypto";
import type { Deps } from "./deps";
import { ApiError } from "./http";

const MINUTE = 60_000;
export const LIMITS = {
  loginByUser: { max: 10, windowMs: 15 * MINUTE },
  loginByIp: { max: 60, windowMs: 15 * MINUTE },
  registerByIp: { max: 20, windowMs: 60 * MINUTE },
  otpByMobile: { max: 10, windowMs: 60 * MINUTE },
  otpVerifyByIp: { max: 100, windowMs: 15 * MINUTE },
  resetByAccount: { max: 5, windowMs: 60 * MINUTE },
  resetByIp: { max: 30, windowMs: 60 * MINUTE },
  refreshByIp: { max: 300, windowMs: 15 * MINUTE },
  kycStartByUser: { max: 5, windowMs: 60 * MINUTE },
  bankByUser: { max: 5, windowMs: 24 * 60 * MINUTE },
  assistantByIp: { max: 60, windowMs: 10 * MINUTE },
  callbackByIp: { max: 5, windowMs: 60 * MINUTE },
  chatByUser: { max: 30, windowMs: 10 * MINUTE },
} as const;

export type LimitName = keyof typeof LIMITS;

function bucketFor(deps: Deps, name: LimitName, key: string) {
  const window = Math.floor(deps.now().getTime() / LIMITS[name].windowMs);
  // Hashed, so the table never holds mobile numbers or IP addresses.
  return `${name}:${window}:${keyedHash(deps.config.hashKey, "rate", key).slice(0, 32)}`;
}

/** Counts one request and refuses it once the limit for this window is passed. */
export async function limit(deps: Deps, name: LimitName, key: string): Promise<void> {
  const { max, windowMs } = LIMITS[name];
  const bucket = bucketFor(deps, name, key);
  await deps.db
    .insert(rateLimits)
    .values({ bucket, hits: 1, expiresAt: new Date(deps.now().getTime() + windowMs) })
    .onConflictDoUpdate({ target: rateLimits.bucket, set: { hits: sql`${rateLimits.hits} + 1` } });
  const [row] = await deps.db.select({ hits: rateLimits.hits }).from(rateLimits).where(eq(rateLimits.bucket, bucket));
  if (row.hits > max) throw new ApiError(429, "TOO_MANY_ATTEMPTS", "Too many attempts. Please wait a while and try again.");
}

export async function clearLimit(deps: Deps, name: LimitName, key: string): Promise<void> {
  await deps.db.delete(rateLimits).where(eq(rateLimits.bucket, bucketFor(deps, name, key)));
}
