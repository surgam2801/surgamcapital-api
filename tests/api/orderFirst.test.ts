// Exchanges such as BSE StAR MF take the order first and the money after it, against their own order
// numbers. These tests run the same purchase through that flow.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { orderBaskets, orders, payments, rateLimits } from "../../drizzle/schema";
import type { ExchangeProvider, PaymentProvider } from "../../server/api/providers/types";
import { pollOrders, pollPayments } from "../../server/api/settlement";
import { investor, place, startApi, type Harness } from "./harness";

vi.mock("../../server/mf/amfi", async () => (await import("./fakeFunds")).amfi);
vi.mock("../../server/mf/history", async () => (await import("./fakeFunds")).navs);

let h: Harness;
let calls: string[];
let seen: { orderRefs?: string[]; amount: number }[];
let original: { exchange: ExchangeProvider; payment: PaymentProvider };
let reject = false;

beforeAll(async () => {
  h = await startApi();
  original = { exchange: h.deps.providers.exchange, payment: h.deps.providers.payment };
  h.deps.providers.exchange = {
    paymentAfterOrder: true,
    async submit(order) {
      calls.push(`order:${order.orderNumber}`);
      return reject ? { status: "REJECTED", exchangeRef: "", reason: "Scheme closed for purchase." } : { status: "ACCEPTED", exchangeRef: `BSE-${order.orderNumber}` };
    },
    status: (order) => original.exchange.status(order),
  };
  h.deps.providers.payment = {
    async collect(input) {
      calls.push(`pay:${input.reference}`);
      seen.push({ orderRefs: input.orderRefs, amount: input.amount });
      return original.payment.collect(input);
    },
    status: (ref) => original.payment.status(ref),
  };
});
afterAll(() => h.close());
beforeEach(async () => {
  calls = [];
  seen = [];
  reject = false;
  await h.deps.db.delete(rateLimits);
  h.setNow("2026-12-12T06:00:00Z");
});

const buy = (token: string, userBank: string, amount = 5000) => place(h, token, { mode: "LUMPSUM", lines: [{ schemeId: "1001", amount }], paymentMethodId: `upi:${userBank}` });

describe("order first, then payment", () => {
  it("sends the order, then pays against the exchange's order number, then allots", async () => {
    const u = await investor(h);
    const r = await buy(u.token, u.bank.id);
    expect(r.status).toBe(200);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatch(/^order:SC-ORD-/);
    expect(calls[1]).toMatch(/^pay:SC-ORD-.*-PAY$/);
    expect(seen).toEqual([{ amount: 5000, orderRefs: [expect.stringMatching(/^BSE-SC-ORD-/)] }]);

    const [basket] = await h.deps.db.select().from(orderBaskets).where(eq(orderBaskets.reference, r.body.data.reference));
    expect(basket.status).toBe("PROCESSING");
    await pollOrders(h.deps);
    const [o] = await h.deps.db.select().from(orders).where(eq(orders.basketId, basket.id));
    expect(o.exchangeStatus).toBe("ALLOTTED");
    expect(calls).toHaveLength(2); // nothing was sent or charged twice
  });

  it("charges nothing when the exchange rejects the order", async () => {
    const u = await investor(h);
    reject = true;
    const r = await buy(u.token, u.bank.id);
    expect(r.status).toBe(200);
    expect(calls.some((c) => c.startsWith("pay:"))).toBe(false);
    const [basket] = await h.deps.db.select().from(orderBaskets).where(eq(orderBaskets.reference, r.body.data.reference));
    const [p] = await h.deps.db.select().from(payments).where(eq(payments.basketId, basket.id));
    expect(p.status).toBe("FAILED");
    expect(p.failureReason).toContain("nothing was charged");
    const [o] = await h.deps.db.select().from(orders).where(eq(orders.basketId, basket.id));
    expect(o.exchangeStatus).toBe("REJECTED");
    expect(o.rejectionReason).toContain("closed");
  });

  it("waits, and then pays once the order is accepted, when the exchange was down", async () => {
    const u = await investor(h);
    const spy = vi.spyOn(h.deps.providers.exchange, "submit").mockRejectedValueOnce(new Error("timeout"));
    const r = await buy(u.token, u.bank.id);
    expect(r.status).toBe(200);
    expect(calls.some((c) => c.startsWith("pay:"))).toBe(false); // no order number yet, so no payment
    const [basket] = await h.deps.db.select().from(orderBaskets).where(eq(orderBaskets.reference, r.body.data.reference));
    expect(basket.status).toBe("PENDING");
    spy.mockRestore();
    await (await import("../../server/api/settlement")).submitQueued(h.deps);
    await pollPayments(h.deps);
    expect(calls.filter((c) => c.startsWith("order:"))).toHaveLength(1); // the same order number, sent again
    expect(calls.filter((c) => c.startsWith("pay:"))).toHaveLength(1);
    const [after] = await h.deps.db.select().from(orderBaskets).where(eq(orderBaskets.id, basket.id));
    expect(after.status).toBe("PROCESSING");
  });
});
