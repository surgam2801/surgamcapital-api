// The same code serves the mock exchange and a real one. These tests switch the exchange to BSE's
// capabilities and check that rules, views and the app's setup answer follow, with no BSE-specific code.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { rateLimits } from "../../drizzle/schema";
import { BSE_CAPABILITIES, DEFAULT_CAPABILITIES, capabilitiesOf, withOverrides } from "../../server/api/capabilities";
import type { ExchangeProvider, MandateProvider } from "../../server/api/providers/types";
import { investor, place, startApi, type Harness } from "./harness";

vi.mock("../../server/mf/amfi", async () => (await import("./fakeFunds")).amfi);
vi.mock("../../server/mf/history", async () => (await import("./fakeFunds")).navs);

const ANSWERS = {
  occupation: "SERVICE", incomeSlab: "10_TO_25_LAKH", sourceOfWealth: "SALARY", pepStatus: "NO", birthPlace: "Pune",
  addressLine1: "14 Lake View Road", city: "Bengaluru", stateCode: "KA", pincode: "560038",
  bornInIndia: true, taxResidentOnlyInIndia: true, fatcaConfirmed: true,
};

let h: Harness;
let mockExchange: ExchangeProvider;
let mockMandate: MandateProvider;

beforeAll(async () => {
  h = await startApi();
  mockExchange = h.deps.providers.exchange;
  mockMandate = h.deps.providers.mandate;
});
afterAll(() => h.close());
beforeEach(async () => {
  await h.deps.db.delete(rateLimits);
  h.setNow("2026-12-12T06:00:00Z");
  h.deps.providers.exchange = mockExchange;
  h.deps.providers.mandate = mockMandate;
});

/** Behaves like BSE: order first, no UPI AutoPay, restricted SIP changes, a fund-house confirmation page. */
const asBse = () => {
  h.deps.providers.exchange = {
    paymentAfterOrder: true,
    capabilities: BSE_CAPABILITIES,
    submit: (o) => mockExchange.submit(o),
    status: (o) => mockExchange.status(o),
  };
  h.deps.providers.mandate = { supportedTypes: BSE_CAPABILITIES.mandateTypes, create: (i) => mockMandate.create(i) };
};
const lump = (u: { bank: { id: string } }) => ({ mode: "LUMPSUM", lines: [{ schemeId: "1001", amount: 5000 }], paymentMethodId: `upi:${u.bank.id}` });
const setup = async (token: string) => (await h.call("GET", "/invest/setup", { token })).body.data;

describe("capabilities", () => {
  it("defaults describe the mock, and a provider changes only what differs", () => {
    expect(capabilitiesOf(h.deps)).toEqual(DEFAULT_CAPABILITIES);
    asBse();
    expect(capabilitiesOf(h.deps)).toEqual(BSE_CAPABILITIES);
    expect(withOverrides(DEFAULT_CAPABILITIES, { sip: { resume: false } }).sip).toEqual({ stepUp: true, pauseUntilDate: true, pauseByCount: true, resume: false });
  });

  it("tells the app what is allowed through /invest/setup", async () => {
    const u = await investor(h);
    expect((await setup(u.token)).exchange).toMatchObject({ profileRequired: false, profileComplete: true, payAfterOrder: false, mandateTypes: ["UPI_AUTOPAY", "ENACH"] });
    asBse();
    expect((await setup(u.token)).exchange).toEqual({
      profileRequired: true, profileComplete: false, payAfterOrder: true,
      sip: { stepUp: false, pauseUntilDate: false, pauseByCount: true, resume: false }, mandateTypes: ["ENACH"],
    });
    await h.call("PUT", "/investors/me/exchange-profile", { token: u.token, body: ANSWERS });
    expect((await setup(u.token)).exchange.profileComplete).toBe(true);
  });
});

describe("exchange that needs About you", () => {
  it("blocks orders until it is filled in, then allows them", async () => {
    const u = await investor(h);
    asBse();
    const blocked = await place(h, u.token, lump(u));
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe("PROFILE_INCOMPLETE");
    await h.call("PUT", "/investors/me/exchange-profile", { token: u.token, body: ANSWERS });
    expect((await place(h, u.token, lump(u))).status).toBe(200);
  });

  it("does not ask the mock exchange's investors for it", async () => {
    const u = await investor(h);
    expect((await place(h, u.token, lump(u))).status).toBe(200);
  });
});

describe("SIP rules follow the exchange", () => {
  it("refuses a yearly increase when it cannot be applied", async () => {
    const u = await investor(h);
    await h.call("PUT", "/investors/me/exchange-profile", { token: u.token, body: ANSWERS });
    asBse();
    const body = { mode: "SIP", lines: [{ schemeId: "1001", amount: 2000 }], sipDay: 20, annualStepUpPercent: 10, paymentMethodId: `mandate:${u.mandate.mandateId}` };
    const bad = await h.call("POST", "/orders/otp", { token: u.token, body });
    expect(bad.status).toBe(400);
    expect(bad.body.error.message).toMatch(/yearly increase/);
    expect((await h.call("POST", "/orders/otp", { token: u.token, body: { ...body, annualStepUpPercent: 0 } })).status).toBe(200);
  });

  it("allows pause by count only and no early resume, and says so in the SIP views", async () => {
    const u = await investor(h);
    await h.call("PUT", "/investors/me/exchange-profile", { token: u.token, body: ANSWERS });
    const sip = { mode: "SIP", lines: [{ schemeId: "1001", amount: 2000 }], sipDay: 20, paymentMethodId: `mandate:${u.mandate.mandateId}` };
    expect((await place(h, u.token, sip)).status).toBe(200);
    asBse();
    const list = (await h.call("GET", "/sips", { token: u.token })).body.data;
    expect(list.capabilities).toEqual(BSE_CAPABILITIES.sip);
    const id = list.items[0].id;
    expect((await h.call("POST", `/sips/${id}/pause`, { token: u.token, body: { until: "2027-02-01" } })).status).toBe(400);
    expect((await h.call("POST", `/sips/${id}/pause`, { token: u.token, body: { instalments: 1 } })).body.data.status).toBe("PAUSED");
    const resume = await h.call("POST", `/sips/${id}/resume`, { token: u.token });
    expect(resume.status).toBe(409);
    expect(resume.body.error.code).toBe("NOT_AVAILABLE");
    expect((await h.call("GET", `/sips/${id}`, { token: u.token })).body.data.capabilities).toEqual(BSE_CAPABILITIES.sip);
  });
});

describe("mandates and bank accounts follow the exchange", () => {
  it("refuses a mandate type the exchange cannot register", async () => {
    const u = await investor(h);
    asBse();
    const upi = await h.call("POST", "/investors/me/mandates", { token: u.token, body: { bankAccountId: u.bank.id, type: "UPI_AUTOPAY", maxAmount: 10000 } });
    expect(upi.status).toBe(400);
    expect(upi.body.error.message).toMatch(/Choose eNACH instead/);
    expect((await h.call("POST", "/investors/me/mandates", { token: u.token, body: { bankAccountId: u.bank.id, type: "ENACH", maxAmount: 10000 } })).status).toBe(201);
  });

  it("shows whether a bank account is registered with the exchange", async () => {
    const u = await investor(h);
    const list = async () => (await h.call("GET", "/investors/me/bank-accounts", { token: u.token })).body.data.items[0].exchangeStatus;
    expect(await list()).toBe("NOT_REQUIRED");
    asBse();
    expect(await list()).toBe("PENDING");
  });
});

describe("fund-house confirmation page", () => {
  it("is shown on the order while the exchange waits, and dropped once it stops asking", async () => {
    const u = await investor(h);
    await h.call("PUT", "/investors/me/exchange-profile", { token: u.token, body: ANSWERS });
    let waiting = true;
    h.deps.providers.exchange = {
      paymentAfterOrder: true,
      submit: (o) => mockExchange.submit(o),
      status: async (o) => (waiting ? { status: "PENDING", authUrl: "https://example.test/confirm/123" } : mockExchange.status(o)),
    };
    const r = await place(h, u.token, lump(u));
    expect(r.status).toBe(200);
    const { pollOrders } = await import("../../server/api/settlement");
    await pollOrders(h.deps);
    const line = async () => (await h.call("GET", `/orders/${r.body.data.reference}`, { token: u.token })).body.data.lines[0];
    expect(await line()).toMatchObject({ status: "ACCEPTED", authUrl: "https://example.test/confirm/123" });
    waiting = false;
    h.deps.providers.exchange = { ...h.deps.providers.exchange, status: async () => ({ status: "PENDING" }) };
    await pollOrders(h.deps);
    expect((await line()).authUrl).toBeNull();
  });
});
