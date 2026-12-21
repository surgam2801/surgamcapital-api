import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { rateLimits, userCredentials, otpChallenges, users } from "../../drizzle/schema";
import { eq } from "drizzle-orm";
import { PASSWORD, newMobile, signUp, startApi, type Harness } from "./harness";

vi.mock("../../server/mf/amfi", async () => (await import("./fakeFunds")).amfi);
vi.mock("../../server/mf/history", async () => (await import("./fakeFunds")).navs);

let h: Harness;
beforeAll(async () => {
  h = await startApi();
});
afterAll(() => h.close());
beforeEach(async () => {
  await h.deps.db.delete(rateLimits);
  h.setNow("2026-12-12T06:00:00Z");
});

const login = (username: string, password = PASSWORD) => h.call("POST", "/auth/login", { body: { username, password } });
const verify = (challengeId: string, otp = h.lastOtp()) => h.call("POST", "/auth/otp/verify", { body: { challengeId, otp } });
const wrong = (otp: string) => (otp === "000000" ? "111111" : "000000");

describe("registration", () => {
  it("returns the challenge the app expects and creates the account only after the code", async () => {
    const mobile = newMobile();
    const r = await h.call("POST", "/auth/register", { body: { username: "Asha.N", password: PASSWORD, email: "Asha@Example.com", mobileNumber: mobile } });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ success: true, data: { challengeId: expect.any(String), maskedDestination: `******${mobile.slice(-4)}`, expiresInSeconds: 300 } });
    expect(await h.deps.db.select().from(users).where(eq(users.mobile, mobile))).toHaveLength(0);

    const t = await verify(r.body.data.challengeId);
    expect(t.body.data).toEqual({ accessToken: expect.any(String), refreshToken: expect.any(String), tokenType: "Bearer", expiresInSeconds: 900 });
    const me = await h.call("GET", "/investors/me", { token: t.body.data.accessToken });
    expect(me.body.data).toMatchObject({ email: "asha@example.com", kycStatus: "NOT_STARTED", preferences: { language: "en", theme: "light" } });
  });

  it("keeps a second registration for the same number from changing the first", async () => {
    const mobile = newMobile();
    const body = { username: "owner1", password: PASSWORD, email: "owner1@example.com", mobileNumber: mobile };
    const first = await h.call("POST", "/auth/register", { body });
    const otp = h.lastOtp();
    await h.call("POST", "/auth/register", { body: { ...body, username: "attacker1", password: "attacker password", email: "attacker@example.com" } });
    const attackerOtp = h.lastOtp();
    const attackerChallenge = first.body.data.challengeId;
    expect((await verify(attackerChallenge, otp)).status).toBe(200);
    expect((await login("owner1")).status).toBe(200);
    expect((await login("attacker1", "attacker password")).body.error.code).toBe("INVALID_CREDENTIALS");
    expect(attackerOtp).toMatch(/^\d{6}$/);
  });

  it("refuses a duplicate username, email or mobile, and weak input", async () => {
    const u = await signUp(h, "dup1");
    const body = { username: "dup2", password: PASSWORD, email: "dup2@example.com", mobileNumber: newMobile() };
    for (const change of [{ username: "DUP1" }, { email: "dup1@example.com" }, { mobileNumber: u.mobile }]) {
      const r = await h.call("POST", "/auth/register", { body: { ...body, ...change } });
      expect([r.status, r.body.error.code]).toEqual([409, "DUPLICATE_REGISTRATION"]);
    }
    for (const change of [{ password: "short" }, { mobileNumber: "12345" }, { email: "nope" }, { username: "a b" }]) {
      const r = await h.call("POST", "/auth/register", { body: { ...body, ...change } });
      expect([r.status, r.body.error.code]).toEqual([400, "VALIDATION_ERROR"]);
    }
  });

  it("refuses the loser when two people verify the same username", async () => {
    const reg = (n: string) => h.call("POST", "/auth/register", { body: { username: "race1", password: PASSWORD, email: `${n}@example.com`, mobileNumber: newMobile() } });
    const a = await reg("racea");
    const otpA = h.lastOtp();
    const b = await reg("raceb");
    const otpB = h.lastOtp();
    expect((await verify(a.body.data.challengeId, otpA)).status).toBe(200);
    expect((await verify(b.body.data.challengeId, otpB)).body.error.code).toBe("DUPLICATE_REGISTRATION");
  });
});

describe("sign-in", () => {
  it("accepts the username in any case and rejects bad credentials the same way", async () => {
    await signUp(h, "login1");
    expect((await login("LOGIN1")).status).toBe(200);
    const bad = await login("login1", "wrong password!");
    const unknown = await login("nobody-here");
    expect(bad.status).toBe(401);
    expect(bad.body.error).toEqual(unknown.body.error);
  });

  it("stores neither the password nor the code in readable form", async () => {
    await signUp(h, "secret1");
    await login("secret1");
    const [cred] = await h.deps.db.select().from(userCredentials).innerJoin(users, eq(users.id, userCredentials.userId)).where(eq(users.username, "secret1"));
    expect(cred.usr_cred.passwordHash).toMatch(/^scrypt\$/);
    const all = JSON.stringify(await h.deps.db.select().from(otpChallenges));
    expect(all).not.toContain(h.lastOtp());
    expect(all).not.toContain("secret1@example.com");
  });

  it("stops after five wrong codes, even when the sixth is right", async () => {
    await signUp(h, "guess1");
    const c = (await login("guess1")).body.data.challengeId;
    const otp = h.lastOtp();
    for (let i = 0; i < 5; i++) expect((await verify(c, wrong(otp))).body.error.code).toBe("INVALID_OTP");
    const r = await verify(c, otp);
    expect([r.status, r.body.error.code]).toEqual([429, "TOO_MANY_ATTEMPTS"]);
  });

  it("limits parallel guesses too", async () => {
    await signUp(h, "guess2");
    const c = (await login("guess2")).body.data.challengeId;
    const otp = h.lastOtp();
    const codes = (await Promise.all(Array.from({ length: 12 }, () => verify(c, wrong(otp))))).map((r) => r.body.error.code);
    expect(codes.filter((x) => x === "INVALID_OTP")).toHaveLength(5);
  });

  it("uses a code once and lets it expire", async () => {
    await signUp(h, "once1");
    const c = (await login("once1")).body.data.challengeId;
    const otp = h.lastOtp();
    expect((await verify(c, otp)).status).toBe(200);
    expect((await verify(c, otp)).body.error.code).toBe("OTP_EXPIRED");
    const late = (await login("once1")).body.data.challengeId;
    h.setNow("2026-12-12T06:05:01Z");
    expect((await verify(late)).body.error.code).toBe("OTP_EXPIRED");
  });

  it("resends with a new challenge and retires the old one", async () => {
    await signUp(h, "resend1");
    const old = (await login("resend1")).body.data.challengeId;
    const oldOtp = h.lastOtp();
    const next = await h.call("POST", "/auth/otp/resend", { body: { challengeId: old } });
    expect(next.body.data.challengeId).not.toBe(old);
    expect((await verify(old, oldOtp)).body.error.code).toBe("OTP_EXPIRED");
    expect((await verify(next.body.data.challengeId)).status).toBe(200);
  });

  it("locks the username after ten wrong passwords", async () => {
    await signUp(h, "lock1");
    for (let i = 0; i < 10; i++) expect((await login("lock1", "wrong password!")).status).toBe(401);
    expect((await login("lock1")).status).toBe(429);
    h.setNow("2026-12-12T06:20:00Z");
    expect((await login("lock1")).status).toBe(200);
  });
});

describe("sessions", () => {
  it("rotates refresh tokens and ends the session when one is used twice", async () => {
    const u = await signUp(h, "rotate1");
    const r1 = await h.call("POST", "/auth/refresh", { body: { refreshToken: u.refreshToken } });
    expect(r1.status).toBe(200);
    const token = r1.body.data.accessToken;
    expect((await h.call("GET", "/investors/me", { token })).status).toBe(200);
    const reuse = await h.call("POST", "/auth/refresh", { body: { refreshToken: u.refreshToken } });
    expect([reuse.status, reuse.body.error.code]).toEqual([401, "REFRESH_TOKEN_REUSE"]);
    expect((await h.call("POST", "/auth/refresh", { body: { refreshToken: r1.body.data.refreshToken } })).body.error.code).toBe("INVALID_REFRESH_TOKEN");
    expect((await h.call("GET", "/investors/me", { token })).status).toBe(401);
  });

  it("signs out at once, and access tokens last 15 minutes", async () => {
    const u = await signUp(h, "logout1");
    h.setNow("2026-12-12T06:16:00Z");
    expect((await h.call("GET", "/investors/me", { token: u.token })).status).toBe(401);
    h.setNow("2026-12-12T06:10:00Z");
    expect((await h.call("POST", "/auth/logout", { token: u.token })).body.data).toEqual({ loggedOut: true });
    expect((await h.call("GET", "/investors/me", { token: u.token })).status).toBe(401);
  });

  it("refuses a disabled account", async () => {
    const u = await signUp(h, "blocked1");
    await h.deps.db.update(users).set({ status: "DISABLED" }).where(eq(users.mobile, u.mobile));
    expect((await h.call("GET", "/investors/me", { token: u.token })).status).toBe(401);
    expect((await login("blocked1")).body.error.code).toBe("INVALID_CREDENTIALS");
  });
});

describe("password reset", () => {
  const forgot = (identifier: string) => h.call("POST", "/auth/forgot-password", { body: { identifier } });

  it("works by username, email or mobile and signs every device out", async () => {
    const u = await signUp(h, "reset1");
    for (const id of ["reset1", "RESET1@example.com", u.mobile]) {
      const before = h.sms.length;
      expect((await forgot(id)).status).toBe(200);
      expect(h.sms).toHaveLength(before + 1);
    }
    const c = (await forgot("reset1")).body.data.challengeId;
    const r = await h.call("POST", "/auth/reset-password", { body: { challengeId: c, otp: h.lastOtp(), newPassword: "another long password" } });
    expect(r.body.data).toEqual({ updated: true });
    expect((await h.call("GET", "/investors/me", { token: u.token })).status).toBe(401);
    expect((await login("reset1")).status).toBe(401);
    expect((await login("reset1", "another long password")).status).toBe(200);
  });

  it("does not reveal whether an account exists", async () => {
    await signUp(h, "reset2");
    const before = h.sms.length;
    const unknown = await forgot("no-such-person");
    expect(h.sms).toHaveLength(before);
    const known = await forgot("reset2");
    expect(Object.keys(unknown.body.data).sort()).toEqual(Object.keys(known.body.data).sort());
    expect(unknown.status).toBe(known.status);
    const a = await h.call("POST", "/auth/otp/resend", { body: { challengeId: unknown.body.data.challengeId } });
    const b = await h.call("POST", "/auth/otp/resend", { body: { challengeId: known.body.data.challengeId } });
    expect({ ...a.body.data, challengeId: "" }).toEqual({ ...b.body.data, challengeId: "" });
  });

  it("does not accept a sign-in code for a reset, or the other way round", async () => {
    await signUp(h, "mix1");
    const loginC = (await login("mix1")).body.data.challengeId;
    const r = await h.call("POST", "/auth/reset-password", { body: { challengeId: loginC, otp: h.lastOtp(), newPassword: "another long password" } });
    expect(r.status).toBe(400);
    const resetC = (await forgot("mix1")).body.data.challengeId;
    expect((await verify(resetC)).status).toBe(400);
  });
});

describe("responses", () => {
  it("uses the failure format for unknown paths and bad JSON", async () => {
    const r = await h.call("GET", "/nope");
    expect([r.status, r.body.success, r.body.error.code]).toEqual([404, false, "NOT_FOUND"]);
    const bad = await h.call("POST", "/auth/login", { raw: "{", headers: { "Content-Type": "application/json" } });
    expect([bad.status, bad.body.error.code]).toEqual([400, "VALIDATION_ERROR"]);
  });

  it("asks for sign-in on every private route", async () => {
    for (const p of ["/investors/me", "/investors/me/watchlist", "/investors/me/bank-accounts", "/goals", "/orders", "/sips", "/portfolio/summary", "/invest/setup", "/reports/tax", "/support/advisor-chat/messages"]) {
      const r = await h.call("GET", p);
      expect([p, r.status]).toEqual([p, 401]);
    }
  });
});
