import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { folios, immutableAuditLogs, jobLocks, kycApplications, orderBaskets, schemes, transactions, users } from "../../drizzle/schema";
import { istDate } from "../../server/api/dates";
import { MOCK_PASSWORD } from "../../server/mock/client";
import { clearAll, mockEnv } from "../../server/mock/database";
import { random, walk } from "../../server/mock/market";
import { LOGINS, seed, seededAt } from "../../server/mock/seed";
import { investor, place, startApi, type Harness } from "./harness";

vi.mock("../../server/mf/amfi", async () => (await import("./fakeFunds")).amfi);
vi.mock("../../server/mf/history", async () => (await import("./fakeFunds")).navs);

const NOW = "2026-12-12T06:00:00Z";
let h: Harness;
let seededAudits = 0; // signing in below adds more

beforeAll(async () => {
  h = await startApi(NOW);
  expect(await seed(h.deps.config, h.deps.db, { now: new Date(NOW) })).toBe(true);
  seededAudits = (await h.deps.db.select().from(immutableAuditLogs)).length;
}, 180_000);
afterAll(() => h.close());

async function signIn(username: string, on = h) {
  const c = await on.call("POST", "/auth/login", { body: { username, password: MOCK_PASSWORD } });
  const r = await on.call("POST", "/auth/otp/verify", { body: { challengeId: c.body.data.challengeId, otp: on.lastOtp() } });
  const token = r.body.data.accessToken as string;
  return async (path: string) => {
    const res = await on.call("GET", path, { token });
    expect(res.status, `${path}: ${JSON.stringify(res.body)}`).toBe(200);
    return res.body.data;
  };
}

describe("the mock database", () => {
  const env = (more: Record<string, string>) => ({ ...more }) as unknown as NodeJS.ProcessEnv;
  it("is refused outside development", () => {
    expect(() => mockEnv(env({ NODE_ENV: "production" }))).toThrow(/development only/);
    expect(() => mockEnv(env({}))).toThrow(/development only/);
  });
  it("never uses the real database", () => {
    const real = "postgres://surgam@localhost:5432/surgamcapital";
    const set = mockEnv(env({ NODE_ENV: "development", DATABASE_URL: real }));
    expect(set.DATABASE_URL).toMatch(/^pglite:.*pglite-mock$/);
    expect(set.FILE_STORE_DIR).toMatch(/files-mock$/);
    expect(() => mockEnv(env({ NODE_ENV: "development", MOCK_DATABASE_URL: real }))).toThrow(/containing 'mock'/);
    const mock = "postgres://surgam@localhost:5432/surgam_mock";
    expect(mockEnv(env({ NODE_ENV: "development", MOCK_DATABASE_URL: mock })).DATABASE_URL).toBe(mock);
    expect(() => mockEnv(env({ NODE_ENV: "development", MOCK_DATABASE_URL: mock, DATABASE_URL: mock }))).toThrow(/different databases/);
  });
  it("is filled once", async () => {
    const before = await h.deps.db.select().from(transactions);
    expect(await seed(h.deps.config, h.deps.db, { now: new Date(NOW) })).toBe(false);
    expect((await h.deps.db.select().from(transactions)).length).toBe(before.length);
    expect(await seededAt(h.deps.db)).toEqual(new Date(NOW));
  });
});

describe("mock investors", () => {
  it("cover every stage of KYC", async () => {
    const status: Record<string, string> = {};
    for (const [name] of LOGINS) status[name] = (await (await signIn(name))("/investors/me")).kycStatus;
    expect(status).toEqual({ "priya.nair": "COMPLETED", "rohan.nair": "COMPLETED", "anita.nair": "COMPLETED", "new.investor": "NOT_STARTED", "kyc.review": "UNDER_REVIEW", "kyc.rejected": "REJECTED" });
  });

  it("cover every state of an order, a SIP, a mandate and a bank account", async () => {
    const get = await signIn("priya.nair");
    const orders = (await get("/orders?size=50")).items;
    expect(new Set(orders.map((o: any) => o.status))).toEqual(new Set(["PENDING", "PROCESSING", "SUCCESSFUL", "FAILED"]));
    expect(new Set(orders.map((o: any) => o.mode))).toEqual(new Set(["SIP", "LUMPSUM", "REDEMPTION"]));
    expect(orders.some((o: any) => o.payment?.status === "FAILED" && o.payment.failureReason)).toBe(true);
    expect(orders.some((o: any) => o.status === "SUCCESSFUL" && o.lines.some((l: any) => l.status === "REJECTED" && l.reason))).toBe(true);

    const sips = (await get("/sips")).items;
    expect(new Set(sips.map((s: any) => s.status))).toEqual(new Set(["ACTIVE", "PAUSED", "STOPPED"]));
    const all = (await Promise.all(sips.map((s: any) => get(`/sips/${s.id}`)))).flatMap((s: any) => s.instalments);
    expect(all.some((i: any) => i.status === "FAILED" && /balance/.test(i.failureReason))).toBe(true);

    expect((await get("/investors/me/mandates")).items.map((m: any) => m.status)).toEqual(["ACTIVE", "PENDING"]);
    expect((await get("/investors/me/bank-accounts")).items.map((b: any) => b.verificationStatus)).toEqual(["VERIFIED", "VERIFIED", "MISMATCH"]);
    const types = new Set((await get("/portfolio/transactions?size=100")).items.map((t: any) => t.type));
    for (const t of ["PURCHASE", "SIP", "REDEMPTION", "SWITCH_IN", "SWITCH_OUT"]) expect(types.has(t) || (await get(`/portfolio/transactions?type=${t}`)).totalElements > 0, t).toBe(true);
  });

  it("fill the profile, goals, watchlist, chat and featured funds", async () => {
    const get = await signIn("priya.nair");
    const me = await get("/investors/me");
    expect(me.familyMembers.map((m: any) => m.name)).toEqual(["Priya Nair", "Rohan Nair"]); // Anita has not agreed yet
    expect(me.advisor).toMatchObject({ name: "Rahul Kumar", arn: "ARN-000001" });
    const goals = await get("/goals");
    expect(goals).toHaveLength(4);
    const plan = await get(`/goals/${goals[0].id}/plan`);
    expect(plan.reduce((n: number, p: any) => n + p.share, 0)).toBeCloseTo(1);
    expect(goals[0].savedAmount).toBeGreaterThan(0);
    expect((await get("/portfolio/allocation")).targetMix).toHaveLength(4);
    expect((await get("/investors/me/watchlist")).items.length).toBeGreaterThan(0);
    expect((await get("/support/advisor-chat/messages")).messages.map((m: any) => m.sender)).toEqual(["INVESTOR", "ADVISOR", "INVESTOR", "ADVISOR"]);
    expect((await get("/mutual-funds/featured")).items.length).toBeGreaterThan(2);
  });
});

describe("mock data behaves like real data", () => {
  it("has the same payloads", async () => {
    const real = await startApi(NOW);
    const u = await investor(real);
    await place(real, u.token, { mode: "LUMPSUM", lines: [{ schemeId: "1001", amount: 5000 }], paymentMethodId: `upi:${u.bank.id}` });
    const { runJobs } = await import("../../server/api/jobs");
    await runJobs(real.deps);
    const realGet = async (path: string) => (await real.call("GET", path, { token: u.token })).body.data;
    const mockGet = await signIn("priya.nair");
    const keys = (v: any): string[] => Object.keys(v).sort();
    for (const path of ["/investors/me", "/invest/setup", "/portfolio/summary", "/portfolio/allocation", "/mutual-funds/schemes/1001"]) expect(keys(await mockGet(path)), path).toEqual(keys(await realGet(path)));
    for (const path of ["/orders", "/portfolio/holdings", "/portfolio/transactions", "/investors/me/bank-accounts", "/investors/me/mandates", "/mutual-funds/schemes"]) {
      expect(keys((await mockGet(path)).items[0]), path).toEqual(keys((await realGet(path)).items[0]));
    }
    await real.close();
  });

  it("values every holding from its own transactions", async () => {
    const get = await signIn("priya.nair");
    const { items, currentValue } = await get("/portfolio/holdings");
    expect(items.length).toBeGreaterThan(5);
    expect(items.reduce((n: number, i: any) => n + i.value, 0)).toBeCloseTo(currentValue, 1);
    const rows = await h.deps.db.select({ t: transactions, investorId: folios.investorId, code: schemes.amfiCode }).from(transactions).innerJoin(folios, eq(folios.id, transactions.folioId)).innerJoin(schemes, eq(schemes.id, transactions.schemeId));
    for (const { t } of rows) expect(Math.abs(Number(t.units) * Number(t.nav) - Number(t.amount))).toBeLessThan(Number(t.nav) * 0.0001 + Number(t.units) * 0.0001 + 0.01); // stored to 4 decimals
    for (const i of items) {
      const d = await get(`/portfolio/holdings/${i.id}`);
      const mine = rows.filter((r) => String(r.investorId) === i.memberId && r.code === i.schemeId);
      const units = mine.reduce((n, { t }) => n + (["REDEMPTION", "SWITCH_OUT"].includes(t.type) ? -1 : 1) * Number(t.units), 0);
      expect(d.units).toBeCloseTo(units, 3);
    }
  });

  it("is spread over time, and nothing lies in the future", async () => {
    const { db } = h.deps;
    const baskets = await db.select().from(orderBaskets);
    const times = baskets.map((b) => b.createdAt.getTime());
    expect(Math.max(...times)).toBeLessThanOrEqual(Date.parse(NOW));
    expect(Math.max(...times) - Math.min(...times)).toBeGreaterThan(1000 * 86_400_000);
    for (const { createdAt, tradeDate } of await db.select().from(transactions)) expect(tradeDate <= istDate(createdAt), `${tradeDate} ${createdAt.toISOString()}`).toBe(true);
    const audits = (await db.select().from(immutableAuditLogs).orderBy(immutableAuditLogs.id)).slice(0, seededAudits);
    expect(audits.length).toBeGreaterThan(50);
    for (const a of audits) expect(a.createdAt.getTime()).toBeLessThanOrEqual(Date.parse(NOW));
  });

  it("keeps private values encrypted or masked", async () => {
    const [row] = await h.deps.db.select({ a: kycApplications }).from(kycApplications).innerJoin(users, eq(users.id, kycApplications.userId)).where(eq(users.name, "Priya Nair"));
    expect(row.a.panMasked).toBe("******001Z");
    expect(row.a.panEncrypted).not.toContain("ZZZPN0001Z");
  });

  it("lets the next order go through", async () => {
    const c = await h.call("POST", "/auth/login", { body: { username: "rohan.nair", password: MOCK_PASSWORD } });
    const token = (await h.call("POST", "/auth/otp/verify", { body: { challengeId: c.body.data.challengeId, otp: h.lastOtp() } })).body.data.accessToken;
    const setup = (await h.call("GET", "/invest/setup", { token })).body.data;
    const r = await place(h, token, { mode: "LUMPSUM", lines: [{ schemeId: "1005", amount: 6000 }], paymentMethodId: setup.paymentMethodOptions[0].id });
    expect(r.body.data.status).toBe("PROCESSING");
    // ELSS units bought under 3 years ago stay locked.
    const elss = (await h.call("GET", "/portfolio/holdings", { token })).body.data.items.find((i: any) => i.schemeId === "1003" && i.owner === "Rohan Nair");
    const refused = await h.call("POST", "/orders/otp", { token, body: { holdingId: elss.id, all: true } });
    expect(refused.body.error.code).toBe("NOTHING_TO_REDEEM");
  });
});

it("makes the same numbers every time, ending at the latest NAV", () => {
  expect(random("a")()).toBe(random("a")());
  const series = walk("1001", "2026-01-01", "2026-12-11", 114.62, 0.12, 0.009);
  expect(series.at(-1)).toEqual({ date: "2026-12-11", nav: 114.62 });
  expect(series).toEqual(walk("1001", "2026-01-01", "2026-12-11", 114.62, 0.12, 0.009));
});

// Last, because it changes the data.
it("starts again after an unfinished run, and can be cleared", async () => {
  await h.deps.db.delete(jobLocks);
  expect(await seededAt(h.deps.db)).toBeNull();
  await clearAll(h.deps.db);
  expect(await h.deps.db.select().from(users)).toHaveLength(0);
  expect(await h.deps.db.select().from(transactions)).toHaveLength(0);
});
