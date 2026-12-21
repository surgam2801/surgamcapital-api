import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { familyGroupMembers, familyGroups, goalPlanLines, investorProfiles, kycApplications, mandates, nominees, orders, payments, providerEvents, rateLimits, recurringPlans, schemes, sipInstalments, transactions, users } from "../../drizzle/schema";
import { runJobs } from "../../server/api/jobs";
import { pollOrders } from "../../server/api/settlement";
import { runDueSips } from "../../server/api/sips";
import { signWebhook } from "../../server/api/webhooks";
import { investor, newPan, place, signUp, startApi, uploadSelfie, type Harness, type Investor } from "./harness";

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

const START = { pan: "", aadhaarNumber: "2345 6789 0123", consent: true };
const get = (path: string, token: string) => h.call("GET", path, { token });
const post = (path: string, token: string, body?: unknown) => h.call("POST", path, { token, body });
const lumpsum = (u: Investor, amount = 5000, schemeId = "1001") => ({ mode: "LUMPSUM", lines: [{ schemeId, amount }], paymentMethodId: `upi:${u.bank.id}` });
const sip = (u: Investor, amount = 2000, sipDay = 20) => ({ mode: "SIP", lines: [{ schemeId: "1001", amount }], sipDay, annualStepUpPercent: 10, paymentMethodId: `mandate:${u.mandate.mandateId}` });
/** Buys and gets the units. */
async function buy(u: Investor, amount: number, schemeId = "1001", extra = {}) {
  const r = await place(h, u.token, { ...lumpsum(u, amount, schemeId), ...extra });
  expect(r.status).toBe(200);
  await pollOrders(h.deps);
  return r.body.data.reference as string;
}

describe("KYC", () => {
  it("goes through every step, keeping only the last four Aadhaar digits", async () => {
    const { token } = await signUp(h);
    const a = (await post("/onboarding", token)).body.data;
    expect(a).toMatchObject({ applicationId: expect.any(String), status: "NOT_STARTED", maskedPan: null, details: null });
    const pan = newPan();
    const s = await post(`/onboarding/${a.applicationId}/kyc/start`, token, { ...START, pan });
    expect(s.body.data).toMatchObject({ status: "OTP_SENT", maskedPan: `******${pan.slice(-4)}`, maskedAadhaar: "XXXX XXXX 0123", otpSentTo: "******0000" });
    const bad = await post(`/onboarding/${a.applicationId}/kyc/verify-otp`, token, { otp: "999999" });
    expect([bad.status, bad.body.error.code]).toEqual([400, "INVALID_OTP"]);
    const v = await post(`/onboarding/${a.applicationId}/kyc/verify-otp`, token, { otp: "123456" });
    expect(v.body.data).toMatchObject({ status: "SELFIE_REQUIRED", details: { fullName: "Sample Investor", dateOfBirth: "1990-01-15", gender: "FEMALE", address: expect.any(String), source: expect.any(String) } });
    expect((await uploadSelfie(h, token, a.applicationId, new TextEncoder().encode("<html>"))).status).toBe(400);
    expect((await uploadSelfie(h, token, a.applicationId)).body.data.status).toBe("READY_TO_SUBMIT");
    expect((await post(`/onboarding/${a.applicationId}/kyc/submit`, token)).body.data).toMatchObject({ status: "UNDER_REVIEW", submittedAt: expect.any(String) });
    expect((await post("/onboarding", token)).body.data.status).toBe("UNDER_REVIEW");
    h.setNow("2026-12-12T06:01:00Z");
    expect((await post("/onboarding", token)).body.data.status).toBe("COMPLETED");
    expect((await get("/investors/me", token)).body.data).toMatchObject({ fullName: "Sample Investor", kycStatus: "COMPLETED" });

    const stored = JSON.stringify([await h.deps.db.select().from(kycApplications), await h.deps.db.select().from(investorProfiles)]);
    expect(stored).not.toContain("234567890123");
    expect(stored).not.toContain(pan);
    expect(stored).not.toContain("Sample Street");
  });

  it("finishes at once when KYC already exists, and links a PAN to one account only", async () => {
    const pan = "ABCDE1234F";
    const one = await signUp(h);
    const a = (await post("/onboarding", one.token)).body.data.applicationId;
    expect((await post(`/onboarding/${a}/kyc/start`, one.token, { ...START, pan })).body.data.status).toBe("COMPLETED");
    const two = await signUp(h);
    const b = (await post("/onboarding", two.token)).body.data.applicationId;
    const r = await post(`/onboarding/${b}/kyc/start`, two.token, { ...START, pan });
    expect([r.status, r.body.error.code]).toEqual([409, "PAN_ALREADY_REGISTERED"]);
  });

  it("sends an unmatched existing record through Aadhaar instead of trusting the PAN", async () => {
    const original = h.deps.providers.kyc.lookup;
    h.deps.providers.kyc.lookup = async () => ({ found: true, identityMatched: false });
    const { token } = await signUp(h);
    const a = (await post("/onboarding", token)).body.data.applicationId;
    expect((await post(`/onboarding/${a}/kyc/start`, token, { ...START, pan: newPan() })).body.data.status).toBe("OTP_SENT");
    h.deps.providers.kyc.lookup = original;
  });

  it("needs consent, refuses skipped steps and hides other people's applications", async () => {
    const one = await signUp(h);
    const two = await signUp(h);
    const a = (await post("/onboarding", one.token)).body.data.applicationId;
    expect((await post(`/onboarding/${a}/kyc/start`, one.token, { ...START, pan: newPan(), consent: false })).status).toBe(400);
    expect((await post(`/onboarding/${a}/kyc/submit`, one.token)).body.error.code).toBe("INVALID_STATE");
    expect((await post(`/onboarding/${a}/kyc/start`, two.token, { ...START, pan: newPan() })).status).toBe(404);
  });
});

describe("payment setup", () => {
  it("needs KYC first and never returns the account number", async () => {
    const { token } = await signUp(h);
    const body = { accountNumber: "50100123456789", ifsc: "hdfc0001234" };
    expect((await post("/investors/me/bank-accounts", token, body)).body.error.code).toBe("KYC_REQUIRED");
    const u = await investor(h);
    const r = await post("/investors/me/bank-accounts", u.token, body);
    expect([r.status, r.body.data]).toEqual([201, { id: expect.any(String), bankName: "HDFC Bank", maskedAccount: "••6789", ifsc: "HDFC0001234", accountType: "SAVINGS", verificationStatus: "VERIFIED", isPrimary: false, exchangeStatus: "NOT_REQUIRED" }]);
    expect((await post("/investors/me/bank-accounts", u.token, body)).body.data.id).toBe(r.body.data.id);
    const failed = await post("/investors/me/bank-accounts", u.token, { ...body, accountNumber: "50100123459999" });
    expect(failed.body.data.verificationStatus).toBe("MISMATCH");
    const unknown = await post("/investors/me/bank-accounts", u.token, { ...body, accountNumber: "50100123450000" });
    expect(unknown.body.data.verificationStatus).toBe("FAILED");
    const m = await post("/investors/me/mandates", u.token, { bankAccountId: failed.body.data.id, type: "ENACH", maxAmount: 5000 });
    expect(m.body.error.code).toBe("BANK_NOT_VERIFIED");
  });

  it("gives the app labels for its confirm page, and never an empty list", async () => {
    const fresh = await signUp(h);
    expect((await get("/invest/setup", fresh.token)).body.data).toMatchObject({ sipMandates: ["Not set up yet"], paymentMethods: ["Not set up yet"], sipMandateOptions: [], nominee: "Not added", advisorName: "Surgam Capital" });
    const u = await investor(h);
    const d = (await get("/invest/setup", u.token)).body.data;
    const last4 = u.bank.maskedAccount;
    expect(d.sipMandates).toEqual([`UPI AutoPay · HDFC ${last4}`]);
    expect(d.paymentMethods).toEqual([`UPI · HDFC ${last4}`, `Net banking · HDFC ${last4}`]);
    expect(d.sipMandateOptions[0]).toEqual({ id: `mandate:${u.mandate.mandateId}`, label: d.sipMandates[0], maxAmount: 25000 });
  });

  it("checks nominees", async () => {
    const u = await investor(h);
    const put = (body: unknown) => h.call("PUT", "/investors/me/nominees", { token: u.token, body });
    const rohan = { fullName: "Rohan Nair", relationship: "Spouse", dateOfBirth: "1962-03-04", sharePct: 60 };
    const child = { fullName: "Aarav Nair", relationship: "Son", dateOfBirth: "2018-01-01", sharePct: 40 };
    expect((await put({ nominees: [rohan] })).body.error.message).toContain("100%");
    expect((await put({ nominees: [rohan, child] })).body.error.message).toContain("guardian");
    const ok = await put({ nominees: [rohan, { ...child, guardianName: "Rohan Nair" }] });
    expect(ok.body.data.nominees).toHaveLength(2);
    expect(ok.body.data.nominees[0].dateOfBirth).toBe("1962-03-04"); // before 1970
    expect((await get("/invest/setup", u.token)).body.data.nominee).toBe("Rohan Nair (spouse) and 1 more");
    expect((await put({ optOut: true })).body.data).toEqual({ optedOut: true, nominees: [] });
  });

  it("keeps an optional nominee PAN encrypted, shows it masked, and carries it over", async () => {
    const u = await investor(h);
    const put = (body: unknown) => h.call("PUT", "/investors/me/nominees", { token: u.token, body });
    const rohan = { fullName: "Rohan Nair", relationship: "Spouse", dateOfBirth: "1962-03-04", sharePct: 100 };
    expect((await put({ nominees: [{ ...rohan, pan: "abc" }] })).status).toBe(400);
    const first = await put({ nominees: [{ ...rohan, pan: "abcde1234f" }] });
    expect(first.body.data.nominees[0].panMasked).toMatch(/234F$/);
    expect(JSON.stringify(first.body)).not.toContain("ABCDE1234F");
    const [row] = await h.deps.db.select().from(nominees).where(and(isNull(nominees.removedAt), eq(nominees.name, "Rohan Nair")));
    expect(row.panEncrypted).toBeTruthy();
    expect(row.panEncrypted).not.toContain("ABCDE1234F");
    // Saved again without the PAN (the app never gets it back): the same person keeps it.
    const again = await put({ nominees: [rohan] });
    expect(again.body.data.nominees[0].panMasked).toBe(first.body.data.nominees[0].panMasked);
    // A different person does not inherit it.
    const other = await put({ nominees: [{ ...rohan, fullName: "Meera Nair" }] });
    expect(other.body.data.nominees[0].panMasked).toBeNull();
  });
});

describe("orders", () => {
  it("places a lump sum, then allots units once the exchange confirms", async () => {
    const u = await investor(h);
    const r = await place(h, u.token, lumpsum(u));
    expect(r.body.data).toMatchObject({ reference: expect.stringMatching(/^SC-ORD-/), mode: "LUMPSUM", status: "PROCESSING", amount: 5000, firstDebit: "2026-12-12", payment: { status: "SUCCESS" } });
    expect((await get("/portfolio/summary", u.token)).body.data.currentValue).toBe(0); // an order is not a holding
    await pollOrders(h.deps);
    const o = (await get(`/orders/${r.body.data.reference}`, u.token)).body.data;
    expect(o).toMatchObject({ status: "SUCCESSFUL", lines: [{ schemeId: "1001", status: "ALLOTTED", allottedUnits: 50, allottedNav: 100 }] });
    expect((await get("/portfolio/summary", u.token)).body.data).toMatchObject({ currentValue: 5000, invested: 5000, gain: 0 });
  });

  it("works with the current app: no order in the code request, a label for the payment", async () => {
    const u = await investor(h);
    const otp = await post("/orders/otp", u.token);
    expect(otp.body.data).toBe(`******${u.mobile.slice(-4)}`);
    const label = (await get("/invest/setup", u.token)).body.data.sipMandates[0];
    const body = { mode: "SIP", goalId: null, lines: [{ schemeId: "1001", schemeName: "Alpha", amount: 2000 }], sipDay: 5, annualStepUpPercent: 10, payment: label, otp: h.lastOtp() };
    const r = await post("/orders", u.token, body);
    expect(r.body.data).toMatchObject({ reference: expect.any(String), firstDebit: "2027-01-05" });
    // A lost reply and a retry must not start a second SIP.
    expect((await post("/orders", u.token, body)).body.data.reference).toBe(r.body.data.reference);
    expect((await get("/sips", u.token)).body.data.items).toHaveLength(1);
    // The same code cannot confirm anything else.
    expect((await post("/orders", u.token, { ...body, lines: [{ schemeId: "1002", amount: 9000 }] })).body.error.code).toBe("IDEMPOTENCY_CONFLICT");
  });

  it("ties a code to the exact order", async () => {
    const u = await investor(h);
    const c = await post("/orders/otp", u.token, lumpsum(u, 5000));
    const r = await post("/orders", u.token, { ...lumpsum(u, 50000), challengeId: c.body.data.challengeId, otp: h.lastOtp() });
    expect([r.status, r.body.error.code]).toEqual([400, "OTP_ORDER_MISMATCH"]);
    expect((await get("/orders", u.token)).body.data.totalElements).toBe(0);
  });

  it("cannot use another person's code", async () => {
    const a = await investor(h);
    const b = await investor(h);
    await post("/orders/otp", a.token);
    const otp = h.lastOtp();
    expect((await post("/orders", b.token, { ...lumpsum(b), otp })).body.error.code).toBe("OTP_EXPIRED");
  });

  it("creates one order for parallel requests with the same key", async () => {
    const u = await investor(h);
    const body = lumpsum(u);
    const c = (await post("/orders/otp", u.token, body)).body.data.challengeId;
    const send = () => h.call("POST", "/orders", { token: u.token, body: { ...body, challengeId: c, otp: h.lastOtp() }, headers: { "Idempotency-Key": "retry-0001" } });
    await Promise.all([send(), send(), send()]);
    const again = await send();
    expect(again.status).toBe(200);
    expect((await get("/orders", u.token)).body.data.totalElements).toBe(1);
    const other = await h.call("POST", "/orders", { token: u.token, body: { ...lumpsum(u, 9000), challengeId: c, otp: "123456" }, headers: { "Idempotency-Key": "retry-0001" } });
    expect(other.body.error.code).toBe("IDEMPOTENCY_CONFLICT");
  });

  it("checks KYC, the fund, minimums and the payment method before sending a code", async () => {
    const fresh = await signUp(h);
    const code = async (token: string, body: unknown) => (await post("/orders/otp", token, body)).body.error?.code;
    expect(await code(fresh.token, { mode: "LUMPSUM", lines: [{ schemeId: "1001", amount: 5000 }] })).toBe("KYC_REQUIRED");
    expect(await code(fresh.token, undefined)).toBe("KYC_REQUIRED");
    const u = await investor(h);
    const before = h.sms.length;
    expect(await code(u.token, lumpsum(u, 999))).toBe("BELOW_MINIMUM");
    expect(await code(u.token, lumpsum(u, 5000, "9999"))).toBe("NOT_FOUND");
    expect(await code(u.token, lumpsum(u, 5000, "1007"))).toBe("SCHEME_CLOSED"); // an ETF
    expect(await code(u.token, { ...lumpsum(u), paymentMethodId: "upi:999999" })).toBe("VALIDATION_ERROR");
    expect(await code(u.token, { ...lumpsum(u), paymentMethodId: undefined, payment: "Not set up yet" })).toBe("VALIDATION_ERROR");
    expect(await code(u.token, { ...lumpsum(u), goalId: "999999" })).toBe("NOT_FOUND");
    expect(await code(u.token, sip(u, 30000))).toBe("MANDATE_LIMIT");
    expect(await code(u.token, { ...sip(u), sipDay: 31 })).toBe("VALIDATION_ERROR");
    await h.call("GET", "/mutual-funds/schemes/1002");
    await place(h, u.token, lumpsum(u, 5000, "1002"));
    await h.deps.db.update(schemes).set({ purchaseAllowed: false }).where(eq(schemes.amfiCode, "1002"));
    expect(await code(u.token, lumpsum(u, 5000, "1002"))).toBe("SCHEME_CLOSED");
    await h.deps.db.update(schemes).set({ purchaseAllowed: true }).where(eq(schemes.amfiCode, "1002"));
    expect(h.sms.length).toBe(before + 1); // only the one order that passed
  });

  it("fails the order when the payment fails, and retries when the provider is down", async () => {
    const u = await investor(h);
    const { payment } = h.deps.providers;
    h.deps.providers.payment = { ...payment, collect: async ({ reference }) => ({ status: "FAILED", providerRef: `x-${reference}`, reason: "Not enough balance." }) };
    const failed = (await place(h, u.token, lumpsum(u))).body.data;
    expect(failed).toMatchObject({ status: "FAILED", payment: { status: "FAILED", failureReason: "Not enough balance." }, lines: [{ status: "FAILED" }] });
    h.deps.providers.payment = { ...payment, collect: async () => Promise.reject(new Error("timeout")) };
    const waiting = (await place(h, u.token, lumpsum(u, 6000))).body.data;
    expect(waiting).toMatchObject({ status: "PENDING", payment: { status: "PENDING" } });
    h.deps.providers.payment = payment;
    await runJobs(h.deps);
    expect((await get(`/orders/${waiting.reference}`, u.token)).body.data.status).toBe("SUCCESSFUL");
    expect((await get("/orders?status=FAILED", u.token)).body.data.items.map((o: any) => o.reference)).toEqual([failed.reference]);
  });

  it("sends an order again after the exchange was down, without a second purchase", async () => {
    const u = await investor(h);
    const { exchange } = h.deps.providers;
    const sent: string[] = [];
    h.deps.providers.exchange = { ...exchange, submit: async () => Promise.reject(new Error("down")) };
    const ref = (await place(h, u.token, lumpsum(u))).body.data.reference;
    h.deps.providers.exchange = { ...exchange, submit: async (o) => (sent.push(o.orderNumber), exchange.submit(o)) };
    await runJobs(h.deps);
    await runJobs(h.deps);
    h.deps.providers.exchange = exchange;
    expect(sent.filter((n) => n.startsWith(ref))).toEqual([`${ref}-1`]);
    expect((await get("/portfolio/transactions", u.token)).body.data.totalElements).toBe(1);
  });
});

describe("redemptions", () => {
  it("redeems by amount, units or everything, and never more than is held", async () => {
    const u = await investor(h);
    await buy(u, 10000);
    const holdingId = (await get("/portfolio/holdings", u.token)).body.data.items[0].id;
    const redeem = (body: object) => place(h, u.token, { holdingId, ...body }, "/orders/redemptions");
    expect((await redeem({ units: 101 })).body.error.code).toBe("NOT_ENOUGH_UNITS");
    expect((await redeem({ amount: 1000, all: true })).status).toBe(400);
    const r = await redeem({ amount: 4000 });
    expect(r.body.data).toMatchObject({ mode: "REDEMPTION", status: "PROCESSING", expectedPayoutDate: "2026-12-16" }); // Saturday + 3 working days
    // 40 units are on their way out, so only 60 are free.
    expect((await redeem({ units: 61 })).body.error.code).toBe("NOT_ENOUGH_UNITS");
    await pollOrders(h.deps);
    expect((await get(`/portfolio/holdings/${holdingId}`, u.token)).body.data).toMatchObject({ units: 60, invested: 6000, value: 6000 });
    expect((await redeem({ all: true })).body.data.lines[0].units).toBe(60);
    await pollOrders(h.deps);
    expect((await get("/portfolio/holdings", u.token)).body.data.items).toEqual([]);
    expect((await redeem({ all: true })).body.error.code).toBe("NOTHING_TO_REDEEM");
  });

  it("keeps ELSS units locked for three years and other people's holdings out of reach", async () => {
    const u = await investor(h);
    await buy(u, 2000, "1003");
    const holdingId = (await get("/portfolio/holdings", u.token)).body.data.items[0].id;
    const r = await post("/orders/otp", u.token, { holdingId, all: true });
    expect([r.body.error.code, r.body.error.message]).toEqual(["NOTHING_TO_REDEEM", expect.stringContaining("3 years")]);
    const other = await investor(h);
    expect((await post("/orders/otp", other.token, { holdingId, all: true })).status).toBe(404);
    expect((await get(`/portfolio/holdings/${holdingId}`, other.token)).status).toBe(404);
  });

  it("lets only one of two parallel redemptions take the units", async () => {
    const u = await investor(h);
    await buy(u, 10000);
    const holdingId = (await get("/portfolio/holdings", u.token)).body.data.items[0].id;
    const ready = [];
    for (let i = 0; i < 2; i++) ready.push({ holdingId, all: true, challengeId: (await post("/orders/otp", u.token, { holdingId, all: true })).body.data.challengeId, otp: h.lastOtp() });
    const codes = (await Promise.all(ready.map((b) => post("/orders/redemptions", u.token, b)))).map((r) => r.body.error?.code ?? "OK");
    expect(codes.sort()).toEqual(["NOTHING_TO_REDEEM", "OK"]);
  });
});

describe("SIPs", () => {
  const planOf = async (u: Investor) => (await get("/sips", u.token)).body.data.items[0];

  it("collects on the due date, once, and shows the instalment", async () => {
    const u = await investor(h);
    const r = await place(h, u.token, sip(u));
    expect(r.body.data).toMatchObject({ mode: "SIP", status: "SUCCESSFUL", firstDebit: "2026-12-20", payment: null });
    expect((await get("/sips", u.token)).body.data).toMatchObject({ monthlyTotal: 2000, runningCount: 1, items: [{ sipDay: 20, nextInstalment: "2026-12-20", paidInstalments: 0, mandateStatus: "ACTIVE" }] });
    await runDueSips(h.deps);
    expect(await h.deps.db.select().from(sipInstalments).where(eq(sipInstalments.planId, Number((await planOf(u)).id)))).toHaveLength(0);
    h.setNow("2026-12-19T19:00:00Z"); // 00:30 on the 20th in India
    await Promise.all([runDueSips(h.deps), runDueSips(h.deps)]);
    await runJobs(h.deps);
    await runJobs(h.deps);
    h.setNow("2026-12-12T06:00:00Z"); // back, so the access token is valid again
    const { token } = u;
    const plan = await planOf(u);
    expect(plan).toMatchObject({ nextInstalment: "2027-01-20", paidInstalments: 1 });
    expect((await get(`/sips/${plan.id}`, token)).body.data.instalments).toEqual([{ number: 1, dueOn: "2026-12-20", amount: 2000, status: "ALLOTTED", failureReason: null }]);
    expect((await get("/portfolio/transactions?type=SIP", token)).body.data.items).toMatchObject([{ amount: 2000, units: 20 }]);
  });

  it("raises the amount each year and skips what it missed long ago", async () => {
    const u = await investor(h);
    await place(h, u.token, sip(u, 1000));
    const id = Number((await planOf(u)).id);
    h.setNow("2027-12-20T06:00:00Z"); // nobody ran the job for a year
    await runDueSips(h.deps);
    const rows = await h.deps.db.select().from(sipInstalments).where(eq(sipInstalments.planId, id));
    expect(rows).toHaveLength(13);
    expect(rows.filter((i) => i.status === "SKIPPED")).toHaveLength(12);
    expect(rows.at(-1)).toMatchObject({ dueOn: "2027-12-20", amount: "1100.00" });
    expect((await h.deps.db.select().from(payments).where(eq(payments.sipInstalmentId, rows.at(-1)!.id)))).toHaveLength(1);
  });

  it("pauses, restarts by itself, resumes and stops", async () => {
    const u = await investor(h);
    await place(h, u.token, sip(u));
    const { id } = await planOf(u);
    expect((await post(`/sips/${id}/pause`, u.token, {})).status).toBe(400);
    expect((await post(`/sips/${id}/pause`, u.token, { instalments: 1 })).body.data).toMatchObject({ status: "PAUSED", pausedUntil: "2027-01-20" });
    h.setNow("2026-12-20T06:00:00Z");
    await runDueSips(h.deps);
    h.setNow("2027-01-20T06:00:00Z");
    await runDueSips(h.deps);
    const rows = await h.deps.db.select().from(sipInstalments).where(eq(sipInstalments.planId, Number(id)));
    expect(rows.map((i) => i.status)[0]).toBe("SKIPPED");
    expect(rows[1].failureReason).toBeNull();
    expect((await h.deps.db.select().from(recurringPlans).where(eq(recurringPlans.id, Number(id))))[0].status).toBe("ACTIVE");

    h.setNow("2026-12-12T06:00:00Z");
    expect((await post(`/sips/${id}/pause`, u.token, { until: "2027-03-01" })).body.data.status).toBe("PAUSED");
    expect((await post(`/sips/${id}/resume`, u.token)).body.data).toMatchObject({ status: "ACTIVE", pausedUntil: null });
    expect((await post(`/sips/${id}/stop`, u.token, { reason: "Changed my mind" })).body.data).toMatchObject({ status: "STOPPED", nextInstalment: null });
    expect((await post(`/sips/${id}/resume`, u.token)).body.error.code).toBe("INVALID_STATE");
    const other = await investor(h);
    expect((await post(`/sips/${id}/stop`, other.token)).status).toBe(404);
  });

  it("does not debit a cancelled mandate", async () => {
    const u = await investor(h);
    await place(h, u.token, sip(u));
    await h.deps.db.update(mandates).set({ status: "CANCELLED" }).where(eq(mandates.id, Number(u.mandate.mandateId)));
    h.setNow("2026-12-20T06:00:00Z");
    await runDueSips(h.deps);
    const [row] = await h.deps.db.select().from(sipInstalments).where(eq(sipInstalments.planId, Number((await h.deps.db.select().from(recurringPlans)).at(-1)!.id)));
    expect(row).toMatchObject({ status: "FAILED", failureReason: "The bank mandate is not active." });
  });
});

describe("goals and portfolio", () => {
  it("counts only money linked to the goal, whatever the app sends", async () => {
    const u = await investor(h);
    const body = { name: "Aarav’s education", targetYear: 2038, targetAmount: 4500000, savedAmount: 999999, monthlySip: 99999, requiredMonthlySip: 15000 };
    const g = await post("/goals", u.token, body);
    expect(g.body.data).toMatchObject({ id: expect.any(String), targetYear: 2038, savedAmount: 0, monthlySip: 0, requiredMonthlySip: 15000 });
    const goalId = g.body.data.id;
    await buy(u, 5000, "1001", { goalId });
    await buy(u, 7000, "1001");
    await place(h, u.token, { ...sip(u), goalId });
    expect((await get("/goals", u.token)).body.data).toMatchObject([{ savedAmount: 5000, monthlySip: 2000 }]);
    expect((await post("/goals", u.token, { ...body, targetYear: 2026 })).status).toBe(400);
    expect((await get("/orders?size=1", u.token)).body.data.items[0].goalName).toBe("Aarav’s education");

    expect((await get(`/goals/${goalId}/plan`, u.token)).body.data).toEqual([]);
    const [row] = await h.deps.db.select().from(schemes).where(eq(schemes.amfiCode, "1001"));
    await h.deps.db.insert(goalPlanLines).values({ goalId: Number(goalId), schemeId: row.id, sharePct: "100.00", validFrom: "2026-12-12" });
    expect((await get(`/goals/${goalId}/plan`, u.token)).body.data).toEqual([{ schemeId: "1001", schemeName: row.schemeName, assetClass: "Equity", share: 1 }]);
    expect((await h.call("DELETE", `/goals/${goalId}`, { token: u.token })).status).toBe(200);
    expect((await get("/goals", u.token)).body.data).toEqual([]);
  });

  it("adds up holdings, allocation, chart and tax report", async () => {
    const u = await investor(h);
    await buy(u, 6000);
    await buy(u, 2000, "1004");
    // An older purchase at half today's NAV, as a registrar would report it.
    const [old] = await h.deps.db.select().from(transactions).orderBy(transactions.id).then((r) => r.filter((t) => t.amount === "6000.00").slice(-1));
    await h.deps.db.update(transactions).set({ tradeDate: "2025-12-11", nav: "75.0000", units: "80.0000" }).where(eq(transactions.id, old.id));

    const s = (await get("/portfolio/summary", u.token)).body.data;
    expect(s).toMatchObject({ invested: 8000, currentValue: 10000, gain: 2000, absoluteReturn: 25, asOf: "2026-12-11" });
    expect(s.xirr).toBeCloseTo(33.33, 1);
    const list = (await get("/portfolio/holdings?sortBy=return", u.token)).body.data;
    expect(list.items.map((i: any) => [i.schemeId, i.value, i.returnPct])).toEqual([["1001", 8000, 33.33], ["1004", 2000, 0]]);
    expect((await get("/portfolio/holdings?assetClass=Debt", u.token)).body.data.items).toHaveLength(1);
    const a = (await get("/portfolio/allocation", u.token)).body.data;
    expect(a).toEqual({ items: [{ name: "Equity", value: 8000, pct: 80 }, { name: "Debt", value: 2000, pct: 20 }], targetMix: null });
    const points = (await get("/portfolio/performance?range=ALL", u.token)).body.data.points;
    expect(points[0]).toEqual({ date: "2025-12-11", invested: 6000, value: 6000 });
    expect(points.at(-1)).toEqual({ date: "2026-12-12", invested: 8000, value: 10000 });
    expect(points.length).toBeLessThanOrEqual(120);

    await place(h, u.token, { holdingId: list.items[0].id, units: 40 }, "/orders/redemptions");
    await pollOrders(h.deps);
    const link = (await get("/reports/tax?type=CAPITAL_GAINS", u.token)).body.data;
    expect(link).toMatchObject({ financialYear: "2026-27", format: "CSV" });
    const path = link.url.replace("http://localhost:3000/api/v1", "");
    const csv = await h.call("GET", path);
    expect(csv.body).toContain("Alpha Large Cap Fund - Regular Plan - Growth");
    expect(csv.body).toContain("2025-12-11,2026-12-11,365,40,3000,4000,1000");
    h.setNow("2026-12-12T06:11:00Z");
    expect((await h.call("GET", path)).status).toBe(410);
  });

  it("shows a relative's portfolio only while they allow it", async () => {
    const a = await investor(h);
    const b = await investor(h);
    await buy(b, 5000);
    const idOf = async (u: Investor) => (await h.deps.db.select({ id: investorProfiles.id }).from(investorProfiles).innerJoin(users, eq(users.id, investorProfiles.userId)).where(eq(users.mobile, u.mobile)))[0].id;
    const [ia, ib] = [await idOf(a), await idOf(b)];
    const value = async (q = "") => (await get(`/portfolio/summary${q}`, a.token)).body;
    const [{ id: familyGroupId }] = await h.deps.db.insert(familyGroups).values({ primaryInvestorId: ia, groupName: "Family" }).returning({ id: familyGroups.id });
    await h.deps.db.insert(familyGroupMembers).values([{ familyGroupId, investorId: ia, displayName: "A", relationship: "Self", accessStatus: "GRANTED" }, { familyGroupId, investorId: ib, displayName: "Rohan", relationship: "Spouse" }]);
    expect((await value()).data.currentValue).toBe(0);
    expect((await value(`?memberId=${ib}`)).error.code).toBe("NOT_FOUND");
    await h.deps.db.update(familyGroupMembers).set({ accessStatus: "GRANTED" }).where(eq(familyGroupMembers.investorId, ib));
    expect((await value()).data.currentValue).toBe(5000);
    expect((await value(`?memberId=${ia}`)).data.currentValue).toBe(0);
    expect((await get("/investors/me", a.token)).body.data.familyMembers).toHaveLength(2);
    // Seeing is not selling.
    const holdingId = (await get("/portfolio/holdings", a.token)).body.data.items[0].id;
    expect((await post("/orders/otp", a.token, { holdingId, all: true })).status).toBe(404);
    await h.deps.db.update(familyGroupMembers).set({ accessStatus: "REVOKED" }).where(eq(familyGroupMembers.investorId, ib));
    expect((await value()).data.currentValue).toBe(0);
  });
});

describe("provider webhooks", () => {
  const send = (event: object, opts: { secret?: string; at?: number; provider?: string } = {}) => {
    const body = JSON.stringify(event);
    const at = opts.at ?? Math.floor(h.deps.now().getTime() / 1000);
    return h.call("POST", `/webhooks/${opts.provider ?? "acme"}`, { raw: body, headers: { "Content-Type": "application/json", "X-Signature": signWebhook(opts.secret ?? "acme-secret", body, at) } });
  };

  it("settles a payment and an allotment once each", async () => {
    const u = await investor(h);
    const { payment } = h.deps.providers;
    h.deps.providers.payment = { ...payment, collect: async ({ reference }) => ({ status: "PENDING", providerRef: `p-${reference}`, paymentUrl: "https://pay.example/1" }) };
    const o = (await place(h, u.token, lumpsum(u))).body.data;
    h.deps.providers.payment = payment;
    expect(o).toMatchObject({ status: "PENDING", payment: { status: "PENDING", url: "https://pay.example/1" } });

    const paid = (id: string, amount: number) => ({ id, type: "payment.succeeded", data: { reference: `${o.reference}-PAY`, amount } });
    expect((await send(paid("w1", 1))).status).toBe(500); // wrong amount: kept for a person to check
    expect((await get(`/orders/${o.reference}`, u.token)).body.data.status).toBe("PENDING");
    expect((await send(paid("w2", 5000))).body.data).toEqual({ received: true, duplicate: false });
    expect((await send(paid("w2", 5000))).body.data).toEqual({ received: true, duplicate: true });

    const allotted = (id: string) => ({ id, type: "order.allotted", data: { orderNumber: `${o.reference}-1`, folioNumber: `F-${o.reference}`, units: 49.5, nav: 101.0101, amount: 5000, tradeDate: "2026-12-11", sourceRef: `R-${o.reference}` } });
    expect((await send(allotted("w3"))).status).toBe(200);
    expect((await send(allotted("w4"))).status).toBe(200);
    expect((await get("/portfolio/transactions", u.token)).body.data.totalElements).toBe(1);
    expect((await get(`/orders/${o.reference}`, u.token)).body.data).toMatchObject({ status: "SUCCESSFUL", lines: [{ allottedUnits: 49.5 }] });
    const [event] = await h.deps.db.select().from(providerEvents).where(eq(providerEvents.externalEventId, "w3"));
    expect(event.payloadEncrypted).not.toContain(o.reference);
  });

  it("rejects bad signatures, old messages and unknown providers", async () => {
    const event = { id: "w9", type: "payment.failed", data: { reference: "x" } };
    expect((await send(event, { secret: "wrong" })).status).toBe(401);
    expect((await send(event, { at: Math.floor(h.deps.now().getTime() / 1000) - 301 })).status).toBe(401);
    expect((await send(event, { provider: "other" })).status).toBe(404);
    expect(await h.deps.db.select().from(providerEvents).where(eq(providerEvents.externalEventId, "w9"))).toHaveLength(0);
  });

  it("splits one order across funds that can fail separately", async () => {
    const u = await investor(h);
    const { exchange } = h.deps.providers;
    h.deps.providers.exchange = { ...exchange, status: async () => ({ status: "PENDING" }) };
    const o = (await place(h, u.token, { ...lumpsum(u), lines: [{ schemeId: "1001", amount: 3000 }, { schemeId: "1002", amount: 2000 }] })).body.data;
    await send({ id: "s1", type: "order.rejected", data: { orderNumber: `${o.reference}-2`, reason: "Fund closed today." } });
    expect((await get(`/orders/${o.reference}`, u.token)).body.data.status).toBe("PROCESSING");
    h.deps.providers.exchange = exchange;
    await pollOrders(h.deps);
    expect((await get(`/orders/${o.reference}`, u.token)).body.data).toMatchObject({ status: "SUCCESSFUL", lines: [{ status: "ALLOTTED" }, { status: "REJECTED", reason: "Fund closed today." }] });
    expect(await h.deps.db.select().from(orders).where(eq(orders.orderNumber, `${o.reference}-2`))).toHaveLength(1);
  });
});
