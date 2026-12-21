import { and, eq, gt, isNull, or } from "drizzle-orm";
import { Router, type Request, type RequestHandler } from "express";
import { SignJWT, jwtVerify } from "jose";
import { z } from "zod";
import { actor } from "../../drizzle/columns";
import { investorProfiles, refreshTokens, sameText, userCredentials, userSessions, users } from "../../drizzle/schema";
import { audit, requestInfo, type RequestInfo } from "./audit";
import { hashPassword, randomToken, sha256, uuid, verifyPassword } from "./crypto";
import { affected, insertId, isDuplicate, type Conn } from "./db";
import type { Deps } from "./deps";
import { ApiError, handle, invalid, parse } from "./http";
import { findChallenge, issueOtp, readPayload, reissueOtp, useOtp, type Challenge } from "./otp";
import { clearLimit, limit } from "./rateLimit";

const ACCESS_TTL_SECONDS = 15 * 60;
const REFRESH_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const ISSUER = "surgamcapital-api";
const AUDIENCE = "surgamcapital-mobile";

export type Identity = { userId: number; role: string; investorId: number; sessionId: number };
// Global augmentation: it also resolves with pnpm, which hides express-serve-static-core from this package.
declare global {
  namespace Express {
    interface Request {
      identity?: Identity;
    }
  }
}

const username = z.string().trim().regex(/^[a-zA-Z0-9._-]{3,40}$/, "Username must be 3 to 40 letters, numbers, dots, dashes or underscores.");
const password = z.string().min(12, "Password must be at least 12 characters.").max(128, "Password must be at most 128 characters.");
const otp = z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code.");
const challengeId = z.string().min(1).max(64);

export function normaliseMobile(input: string): string | null {
  const digits = input.replace(/[^\d]/g, "").replace(/^0(?=\d{10}$)/, "").replace(/^91(?=\d{10}$)/, "");
  return /^[6-9]\d{9}$/.test(digits) ? `+91${digits}` : null;
}

type Registration = { username: string; email: string; mobile: string; passwordHash: string };
type Tokens = { accessToken: string; refreshToken: string; tokenType: "Bearer"; expiresInSeconds: number };

const badCredentials = () => new ApiError(401, "INVALID_CREDENTIALS", "Unable to authenticate with those credentials.");
const badRefresh = () => new ApiError(401, "INVALID_REFRESH_TOKEN", "Your session expired. Please sign in again.");
const duplicate = () => new ApiError(409, "DUPLICATE_REGISTRATION", "An account could not be created with those details.");
export const unauthorised = () => new ApiError(401, "UNAUTHORIZED", "Please sign in to continue.");

async function accessToken(deps: Deps, sessionPublicId: string, userId: number): Promise<string> {
  const now = Math.floor(deps.now().getTime() / 1000);
  return new SignJWT({ sid: sessionPublicId })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(String(userId))
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt(now)
    .setExpirationTime(now + ACCESS_TTL_SECONDS)
    .sign(deps.config.jwtKey);
}

async function addRefreshToken(deps: Deps, db: Conn, sessionId: number, expiresAt: Date): Promise<string> {
  const token = randomToken();
  await db.insert(refreshTokens).values({ sessionId, tokenHash: sha256(token), expiresAt });
  return token;
}

async function startSession(deps: Deps, db: Conn, userId: number, info: RequestInfo): Promise<Tokens> {
  const publicId = uuid();
  const expiresAt = new Date(deps.now().getTime() + REFRESH_TTL_MS);
  const res = await db.insert(userSessions).values({ publicId, userId, expiresAt, ipAddress: info.ip ?? null, userAgent: info.userAgent ?? null }).returning({ id: userSessions.id });
  const refreshToken = await addRefreshToken(deps, db, insertId(res), expiresAt);
  await db.update(users).set({ lastSignedIn: deps.now() }).where(eq(users.id, userId));
  return { accessToken: await accessToken(deps, publicId, userId), refreshToken, tokenType: "Bearer", expiresInSeconds: ACCESS_TTL_SECONDS };
}

async function register(deps: Deps, input: { username: string; password: string; email: string; mobile: string }): Promise<Challenge> {
  const name = input.username.toLowerCase();
  const email = input.email.toLowerCase();
  const [user] = await deps.db.select({ id: users.id }).from(users).where(or(eq(users.mobile, input.mobile), sameText(users.email, email), sameText(users.username, name))).limit(1);
  if (user) throw duplicate();
  // Nothing is created until the code proves the mobile number. The details wait, encrypted,
  // in this challenge, so a second person registering the same number cannot change them.
  const payload: Registration = { username: name, email, mobile: input.mobile, passwordHash: await hashPassword(input.password) };
  return issueOtp(deps, { purpose: "REGISTRATION", mobile: input.mobile, userId: null, payload });
}

async function createAccount(deps: Deps, reg: Registration, info: RequestInfo): Promise<Tokens> {
  try {
    return await deps.db.transaction(async (tx) => {
      const userId = insertId(await tx.insert(users).values({ username: reg.username, mobile: reg.mobile, email: reg.email, role: "INVESTOR", status: "ACTIVE" }).returning({ id: users.id }));
      await tx.insert(userCredentials).values({ userId, passwordHash: reg.passwordHash });
      await tx.insert(investorProfiles).values({ userId });
      await audit(tx, { userId, role: "INVESTOR" }, "REGISTERED", "USER", userId, null, info);
      return startSession(deps, tx, userId, info);
    });
  } catch (err) {
    if (isDuplicate(err)) throw duplicate();
    throw err;
  }
}

// Checked when the username is unknown, so both cases take the same time.
let decoyHash: Promise<string> | null = null;

async function login(deps: Deps, input: { username: string; password: string }): Promise<Challenge> {
  const name = input.username.trim().toLowerCase();
  await limit(deps, "loginByUser", name);
  const [row] = await deps.db
    .select({ hash: userCredentials.passwordHash, userId: users.id, mobile: users.mobile, status: users.status })
    .from(userCredentials)
    .innerJoin(users, eq(users.id, userCredentials.userId))
    .where(sameText(users.username, name));
  const ok = await verifyPassword(input.password, row?.hash ?? (await (decoyHash ??= hashPassword(randomToken()))));
  if (!row || !ok || row.status !== "ACTIVE") throw badCredentials();
  await clearLimit(deps, "loginByUser", name);
  return issueOtp(deps, { purpose: "LOGIN", mobile: row.mobile, userId: row.userId });
}

async function activeUser(db: Conn, userId: number | null) {
  if (userId === null) return null;
  const [user] = await db.select().from(users).where(and(eq(users.id, userId), eq(users.status, "ACTIVE")));
  return user ?? null;
}

async function verifyOtp(deps: Deps, input: { challengeId: string; otp: string }, info: RequestInfo): Promise<Tokens> {
  const row = await useOtp(deps, await findChallenge(deps, input.challengeId), ["LOGIN", "REGISTRATION"], input.otp);
  if (row.purpose === "REGISTRATION") return createAccount(deps, readPayload<Registration>(deps, row), info);
  const user = await activeUser(deps.db, row.userId);
  if (!user) throw badCredentials();
  return deps.db.transaction(async (tx) => {
    await audit(tx, { userId: user.id, role: user.role }, "SIGNED_IN", "USER", user.id, null, info);
    return startSession(deps, tx, user.id, info);
  });
}

async function resend(deps: Deps, publicId: string): Promise<Challenge> {
  const row = await findChallenge(deps, publicId);
  if (!row || row.consumedAt) throw new ApiError(400, "OTP_EXPIRED", "That verification code has expired. Please start again.");
  // An expired code can be replaced for a while; after that the person starts again.
  if (deps.now().getTime() - row.expiresAt.getTime() > 30 * 60_000) throw new ApiError(400, "OTP_EXPIRED", "That verification code has expired. Please start again.");
  const mobile = row.purpose === "REGISTRATION" ? readPayload<Registration>(deps, row).mobile : ((await activeUser(deps.db, row.userId))?.mobile ?? null);
  return reissueOtp(deps, row, mobile);
}

export async function revokeSessions(deps: Deps, db: Conn, where: { userId: number } | { sessionId: number }, reason: string) {
  const target = "userId" in where ? eq(userSessions.userId, where.userId) : eq(userSessions.id, where.sessionId);
  await db.update(userSessions).set({ revokedAt: deps.now(), revokedReason: reason }).where(and(target, isNull(userSessions.revokedAt)));
}

async function refresh(deps: Deps, token: string): Promise<Tokens> {
  const now = deps.now();
  const [row] = await deps.db
    .select({ token: refreshTokens, session: userSessions, status: users.status })
    .from(refreshTokens)
    .innerJoin(userSessions, eq(userSessions.id, refreshTokens.sessionId))
    .innerJoin(users, eq(users.id, userSessions.userId))
    .where(eq(refreshTokens.tokenHash, sha256(token)));
  const sessionPublicId = row?.session.publicId;
  if (!row || !sessionPublicId || row.session.revokedAt || row.token.expiresAt <= now || row.status !== "ACTIVE") throw badRefresh();
  const next = await deps.db.transaction(async (tx) => {
    const used = await tx.update(refreshTokens).set({ usedAt: now }).where(and(eq(refreshTokens.id, row.token.id), isNull(refreshTokens.usedAt)));
    if (affected(used) !== 1) return null;
    const expiresAt = new Date(now.getTime() + REFRESH_TTL_MS);
    await tx.update(userSessions).set({ expiresAt }).where(eq(userSessions.id, row.session.id));
    return addRefreshToken(deps, tx, row.session.id, expiresAt);
  });
  if (!next) {
    // A used token came back, so a copy exists somewhere. End the session for everyone holding it.
    await revokeSessions(deps, deps.db, { sessionId: row.session.id }, "REFRESH_TOKEN_REUSE");
    throw new ApiError(401, "REFRESH_TOKEN_REUSE", "Your session expired. Please sign in again.");
  }
  return { accessToken: await accessToken(deps, sessionPublicId, row.session.userId), refreshToken: next, tokenType: "Bearer", expiresInSeconds: ACCESS_TTL_SECONDS };
}

async function forgotPassword(deps: Deps, identifier: string) {
  const id = identifier.trim().toLowerCase();
  await limit(deps, "resetByAccount", id);
  const mobile = normaliseMobile(id);
  const [user] = await deps.db
    .select({ id: users.id, mobile: users.mobile })
    .from(users)
    .innerJoin(userCredentials, eq(userCredentials.userId, users.id))
    .where(and(eq(users.status, "ACTIVE"), or(sameText(users.username, id), sameText(users.email, id), mobile ? eq(users.mobile, mobile) : undefined)))
    .limit(1);
  // The reply is the same whether or not the account exists.
  const c = await issueOtp(deps, { purpose: "PASSWORD_RESET", mobile: user?.mobile ?? null, userId: user?.id ?? null, wait: false });
  return { challengeId: c.challengeId, expiresInSeconds: c.expiresInSeconds };
}

async function resetPassword(deps: Deps, input: { challengeId: string; otp: string; newPassword: string }, info: RequestInfo) {
  const row = await useOtp(deps, await findChallenge(deps, input.challengeId), ["PASSWORD_RESET"], input.otp);
  const user = await activeUser(deps.db, row.userId);
  if (!user) throw new ApiError(400, "INVALID_OTP", "That verification code is incorrect. Try again.");
  const passwordHash = await hashPassword(input.newPassword);
  await deps.db.transaction(async (tx) => {
    await tx.update(userCredentials).set({ passwordHash, passwordChangedAt: deps.now() }).where(eq(userCredentials.userId, user.id));
    await revokeSessions(deps, tx, { userId: user.id }, "PASSWORD_RESET");
    await audit(tx, { userId: user.id, role: user.role }, "PASSWORD_RESET", "USER", user.id, null, info);
  });
  return { updated: true };
}

async function identify(deps: Deps, req: Request): Promise<Identity> {
  const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1];
  if (!token) throw unauthorised();
  let sid: string;
  try {
    const { payload } = await jwtVerify(token, deps.config.jwtKey, { issuer: ISSUER, audience: AUDIENCE, algorithms: ["HS256"], currentDate: deps.now() });
    sid = String(payload.sid);
  } catch {
    throw unauthorised();
  }
  // Checked on every request, so signing out or blocking an account takes effect at once.
  const [row] = await deps.db
    .select({ sessionId: userSessions.id, userId: users.id, role: users.role, investorId: investorProfiles.id })
    .from(userSessions)
    .innerJoin(users, eq(users.id, userSessions.userId))
    .innerJoin(investorProfiles, eq(investorProfiles.userId, users.id))
    .where(and(eq(userSessions.publicId, sid), isNull(userSessions.revokedAt), gt(userSessions.expiresAt, deps.now()), eq(users.status, "ACTIVE")));
  if (!row) throw unauthorised();
  return row;
}

export function requireAuth(deps: Deps): RequestHandler {
  return (req, _res, next) => {
    identify(deps, req).then((identity) => {
      req.identity = identity;
      actor.run(String(identity.userId), () => next()); // so the database records who makes each change
    }, next);
  };
}

/** Signed-out callers pass. A bad or expired token is still a 401, so the app refreshes it. */
export function optionalAuth(deps: Deps): RequestHandler {
  const required = requireAuth(deps);
  return (req, res, next) => (req.headers.authorization ? required(req, res, next) : next());
}

export function me(req: Request): Identity {
  if (!req.identity) throw unauthorised();
  return req.identity;
}

export function authRouter(deps: Deps): Router {
  const r = Router();
  const ip = (req: Request) => req.ip ?? "unknown";

  r.post("/register", handle(async (req) => {
    await limit(deps, "registerByIp", ip(req));
    const b = parse(z.object({ username, password, email: z.email("Enter a valid email address.").max(254), mobileNumber: z.string().max(20) }), req.body);
    const mobile = normaliseMobile(b.mobileNumber);
    if (!mobile) throw invalid("Enter a valid Indian mobile number.");
    return register(deps, { ...b, mobile });
  }));
  r.post("/login", handle(async (req) => {
    await limit(deps, "loginByIp", ip(req));
    return login(deps, parse(z.object({ username: z.string().min(1).max(100), password: z.string().min(1).max(128) }), req.body));
  }));
  r.post("/otp/verify", handle(async (req) => {
    await limit(deps, "otpVerifyByIp", ip(req));
    return verifyOtp(deps, parse(z.object({ challengeId, otp }), req.body), requestInfo(req));
  }));
  r.post("/otp/resend", handle(async (req) => {
    await limit(deps, "otpVerifyByIp", ip(req));
    return resend(deps, parse(z.object({ challengeId }), req.body).challengeId);
  }));
  r.post("/refresh", handle(async (req) => {
    await limit(deps, "refreshByIp", ip(req));
    return refresh(deps, parse(z.object({ refreshToken: z.string().min(1).max(200) }), req.body).refreshToken);
  }));
  r.post("/forgot-password", handle(async (req) => {
    await limit(deps, "resetByIp", ip(req));
    return forgotPassword(deps, parse(z.object({ identifier: z.string().trim().min(3, "Enter your username, email or mobile number.").max(320) }), req.body).identifier);
  }));
  r.post("/reset-password", handle(async (req) => {
    await limit(deps, "otpVerifyByIp", ip(req));
    return resetPassword(deps, parse(z.object({ challengeId, otp, newPassword: password }), req.body), requestInfo(req));
  }));
  r.post("/logout", requireAuth(deps), handle(async (req) => {
    await revokeSessions(deps, deps.db, { sessionId: me(req).sessionId }, "SIGNED_OUT");
    return { loggedOut: true };
  }));
  return r;
}
