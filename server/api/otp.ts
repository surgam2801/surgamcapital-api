import crypto from "node:crypto";
import { and, eq, isNull, lt, sql } from "drizzle-orm";
import { otpChallenges } from "../../drizzle/schema";
import { decryptText, encryptText, keyedHash, maskMobile, uuid } from "./crypto";
import { affected, insertId } from "./db";
import type { Deps } from "./deps";
import { ApiError } from "./http";
import { limit } from "./rateLimit";

export const OTP_TTL_SECONDS = 300;
const MAX_ATTEMPTS = 5;

type Purpose = (typeof otpChallenges.$inferSelect)["purpose"];
export type Challenge = { challengeId: string; maskedDestination: string; expiresInSeconds: number };

type IssueInput = {
  purpose: Purpose;
  mobile: string | null; // null: the account does not exist; nothing is sent and nobody is told
  userId: number | null;
  payload?: unknown;
  contextHash?: string | null;
  wait?: boolean; // false when the response time must not reveal whether a message was sent
};

const codeHash = (deps: Deps, publicId: string, otp: string) => keyedHash(deps.config.hashKey, "otp", publicId, otp);

export async function issueOtp(deps: Deps, input: IssueInput): Promise<Challenge> {
  let mobile = input.mobile;
  if (mobile) {
    try {
      await limit(deps, "otpByMobile", mobile);
    } catch (err) {
      // A refusal would tell the caller that the account exists, so answer as usual and send nothing.
      if (input.wait === false && err instanceof ApiError) mobile = null;
      else throw err;
    }
  }
  const otp = deps.config.fixedOtp ?? crypto.randomInt(0, 1_000_000).toString().padStart(6, "0");
  const publicId = uuid();
  // A password reset never shows the number, because that too would confirm the account exists.
  const maskedDestination = mobile && input.purpose !== "PASSWORD_RESET" ? maskMobile(mobile) : "";
  const res = await deps.db.insert(otpChallenges).values({
    publicId,
    purpose: input.purpose,
    userId: input.userId,
    otpHash: codeHash(deps, publicId, otp),
    maskedDestination,
    payloadEncrypted: input.payload === undefined ? null : encryptText(deps.config.encryptionKey, JSON.stringify(input.payload), `otp:${publicId}`),
    contextHash: input.contextHash ?? null,
    expiresAt: new Date(deps.now().getTime() + OTP_TTL_SECONDS * 1000),
  }).returning({ id: otpChallenges.id });
  if (mobile) {
    const what = input.purpose === "ORDER" ? "confirm your order" : input.purpose === "PASSWORD_RESET" ? "reset your password" : "sign in";
    const sent = deps.providers.sms.send(mobile, `${otp} is your Surgam Capital code to ${what}. It expires in 5 minutes. Never share it.`);
    if (input.wait === false) {
      sent.catch((err: Error) => console.error(`[api/v1] sending a code failed: ${err.message}`));
    } else {
      try {
        await sent;
      } catch (err) {
        await deps.db.delete(otpChallenges).where(eq(otpChallenges.id, insertId(res)));
        if (err instanceof ApiError) throw err;
        console.error(`[api/v1] sending a code failed: ${(err as Error).message}`);
        throw new ApiError(503, "OTP_NOT_SENT", "We could not send the verification code. Please try again.");
      }
    }
  }
  return { challengeId: publicId, maskedDestination, expiresInSeconds: OTP_TTL_SECONDS };
}

const expired = () => new ApiError(400, "OTP_EXPIRED", "That verification code has expired. Request a new one.");

export async function findChallenge(deps: Deps, publicId: string) {
  const [row] = await deps.db.select().from(otpChallenges).where(eq(otpChallenges.publicId, publicId));
  return row ?? null;
}

type Row = NonNullable<Awaited<ReturnType<typeof findChallenge>>>;

/** Checks the code without using it up. Every call counts as an attempt. */
async function check(deps: Deps, row: Row, otp: string): Promise<void> {
  if (row.consumedAt || row.expiresAt <= deps.now()) throw expired();
  // Count first and compare after, so parallel guesses cannot get past the limit.
  const counted = await deps.db
    .update(otpChallenges)
    .set({ attempts: sql`${otpChallenges.attempts} + 1` })
    .where(and(eq(otpChallenges.id, row.id), lt(otpChallenges.attempts, MAX_ATTEMPTS), isNull(otpChallenges.consumedAt)));
  if (affected(counted) !== 1) throw new ApiError(429, "TOO_MANY_ATTEMPTS", "Too many attempts. Request a new verification code.");
  const a = Buffer.from(codeHash(deps, row.publicId, otp));
  if (!crypto.timingSafeEqual(a, Buffer.from(row.otpHash))) {
    throw new ApiError(400, "INVALID_OTP", "That verification code is incorrect. Try again.");
  }
}

export async function useOtp(deps: Deps, row: Row | null, purposes: Purpose[], otp: string): Promise<Row> {
  if (!row || !purposes.includes(row.purpose)) throw expired();
  await check(deps, row, otp);
  const used = await deps.db
    .update(otpChallenges)
    .set({ consumedAt: deps.now() })
    .where(and(eq(otpChallenges.id, row.id), isNull(otpChallenges.consumedAt)));
  if (affected(used) !== 1) throw expired();
  return row;
}

export function readPayload<T>(deps: Deps, row: Row): T {
  return JSON.parse(decryptText(deps.config.encryptionKey, row.payloadEncrypted ?? "", `otp:${row.publicId}`)) as T;
}

/** Replaces a challenge with a new code. The old code stops working. */
export async function reissueOtp(deps: Deps, row: Row, mobile: string | null): Promise<Challenge> {
  const closed = await deps.db
    .update(otpChallenges)
    .set({ consumedAt: deps.now() })
    .where(and(eq(otpChallenges.id, row.id), isNull(otpChallenges.consumedAt)));
  if (affected(closed) !== 1) throw expired();
  return issueOtp(deps, {
    purpose: row.purpose,
    mobile,
    userId: row.userId,
    payload: row.payloadEncrypted ? readPayload(deps, row) : undefined,
    contextHash: row.contextHash,
    wait: row.purpose !== "PASSWORD_RESET",
  });
}
