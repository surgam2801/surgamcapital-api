// What happens after an order is confirmed: collect the money, send the order to the exchange,
// and record the units. Webhooks, the mock providers and the background job all use these
// functions, and each one is safe to call twice.
import { and, eq, inArray } from "drizzle-orm";
import { folios, holdings, investorProfiles, mandates, orderBaskets, orders, payments, recurringPlans, schemes, sipInstalments, transactions } from "../../drizzle/schema";
import { getScheme } from "../mf/amfi";
import { affected, isDuplicate, type Conn, type Tx } from "./db";
import type { Deps } from "./deps";
import { ApiError } from "./http";
import { buildPosition, flowsOf, round2, xirr, type Txn } from "./positions";
import type { Allotment, ExchangeOrder, PaymentResult } from "./providers/types";

const logFailure = (what: string, err: unknown) => console.error(`[api/v1] ${what}: ${(err as Error).message}`);

// ---------------------------------------------------------------------------
// Payments
// ---------------------------------------------------------------------------

export async function startPayment(deps: Deps, paymentId: number): Promise<void> {
  const [row] = await deps.db
    .select({ p: payments, umrn: mandates.umrn })
    .from(payments)
    .leftJoin(mandates, eq(mandates.id, payments.mandateId))
    .where(and(eq(payments.id, paymentId), eq(payments.status, "PENDING")));
  if (!row) return;
  const { p } = row;
  let orderRefs: string[] | undefined;
  if (deps.providers.exchange.paymentAfterOrder && p.basketId && !p.providerRef) {
    const lines = await deps.db.select({ ref: orders.exchangeRefId, status: orders.exchangeStatus }).from(orders).where(eq(orders.basketId, p.basketId));
    const rejected = lines.find((l) => l.status === "REJECTED" || l.status === "FAILED");
    if (rejected || !lines.length) {
      // An order that never reached the exchange cannot be paid for, and the others must not be either.
      await applyPaymentResult(deps, p.reference, "FAILED", { reason: "One of the orders was not accepted, so nothing was charged." });
      return;
    }
    // Wait until the exchange has numbered every order. The next attempt comes from the background job.
    if (lines.some((l) => !l.ref)) return;
    orderRefs = lines.map((l) => l.ref!);
  }
  let result: PaymentResult | null;
  try {
    result = p.providerRef
      ? await deps.providers.payment.status(p.reference)
      : await deps.providers.payment.collect({ reference: p.reference, amount: Number(p.amount), method: p.method, umrn: row.umrn, orderRefs });
  } catch (err) {
    if (err instanceof ApiError && err.code === "PROVIDER_NOT_CONFIGURED") {
      await applyPaymentResult(deps, p.reference, "FAILED", { reason: err.message });
      return;
    }
    // Unknown outcome. Leave it pending; the background job asks again with the same reference.
    logFailure(`payment ${p.id}`, err);
    return;
  }
  if (!result) return;
  if (!p.providerRef) await deps.db.update(payments).set({ providerRef: result.providerRef, paymentUrl: result.paymentUrl ?? null }).where(eq(payments.id, p.id));
  if (result.status !== "PENDING") await applyPaymentResult(deps, p.reference, result.status, { reason: result.reason });
}

async function payForBasket(deps: Deps, basketId: number): Promise<void> {
  const [p] = await deps.db.select({ id: payments.id }).from(payments).where(and(eq(payments.basketId, basketId), eq(payments.status, "PENDING")));
  if (p) await startPayment(deps, p.id);
}

/** `ref` is our payment reference. Amounts reported by the provider must match ours exactly. */
export async function applyPaymentResult(deps: Deps, ref: string, status: "SUCCESS" | "FAILED", info: { reason?: string; amount?: number } = {}): Promise<void> {
  await deps.db.transaction(async (tx) => {
    const [p] = await tx.select().from(payments).where(eq(payments.reference, ref)).for("update");
    if (!p) throw new Error("Unknown payment reference");
    if (p.status === status) return;
    // For example a success after we told the investor it failed. A person has to look at this.
    if (p.status !== "PENDING") throw new Error(`Payment ${p.id} is already ${p.status}, provider now says ${status}`);
    if (info.amount !== undefined && round2(info.amount) !== Number(p.amount)) throw new Error(`Payment ${p.id}: amount does not match`);
    const ok = status === "SUCCESS";
    const reason = ok ? null : (info.reason ?? "The payment did not go through.").slice(0, 500);
    await tx.update(payments).set({ status, failureReason: reason, paidAt: ok ? deps.now() : null }).where(eq(payments.id, p.id));
    if (p.basketId) {
      await tx.update(orderBaskets).set({ status: ok ? "PROCESSING" : "FAILED" }).where(eq(orderBaskets.id, p.basketId));
      // Only orders still open: one the exchange already rejected keeps its own reason.
      if (!ok) await tx.update(orders).set({ exchangeStatus: "FAILED", rejectionReason: reason }).where(and(eq(orders.basketId, p.basketId), inArray(orders.exchangeStatus, ["QUEUED", "SUBMITTED", "ACCEPTED"])));
    }
    if (p.sipInstalmentId) await tx.update(sipInstalments).set({ status: ok ? "PAID" : "FAILED", failureReason: reason }).where(eq(sipInstalments.id, p.sipInstalmentId));
  });
  if (status === "SUCCESS") await submitQueued(deps);
}

// ---------------------------------------------------------------------------
// Exchange
// ---------------------------------------------------------------------------

/** Buying more from the same fund house goes into the investor's existing folio. */
async function folioFor(db: Conn, investorId: number, amcId: number) {
  const [f] = await db.select({ number: folios.folioNumber }).from(folios).where(and(eq(folios.investorId, investorId), eq(folios.amcId, amcId))).orderBy(folios.id).limit(1);
  return f?.number ?? null;
}

type Open = { kind: "order" | "instalment"; id: number; basketId: number | null; status: string; exchange: ExchangeOrder };

async function openOrders(deps: Deps, stage: "QUEUED" | "SENT"): Promise<Open[]> {
  const lines = await deps.db
    .select({ o: orders, s: schemes, folio: folios.folioNumber })
    .from(orders)
    .innerJoin(orderBaskets, eq(orderBaskets.id, orders.basketId))
    .innerJoin(schemes, eq(schemes.id, orders.schemeId))
    .leftJoin(folios, eq(folios.id, orders.folioId))
    .where(
      and(
        // A purchase gets here only once it is paid for, unless the exchange takes the order first.
        inArray(orderBaskets.status, deps.providers.exchange.paymentAfterOrder ? ["PENDING", "PROCESSING"] : ["PROCESSING"]),
        inArray(orders.orderType, ["PURCHASE", "REDEMPTION"]),
        stage === "QUEUED" ? eq(orders.exchangeStatus, "QUEUED") : inArray(orders.exchangeStatus, ["SUBMITTED", "ACCEPTED"]),
      ),
    )
    .orderBy(orders.id)
    .limit(200);
  const due = await deps.db
    .select({ i: sipInstalments, s: schemes })
    .from(sipInstalments)
    .innerJoin(recurringPlans, eq(recurringPlans.id, sipInstalments.planId))
    .innerJoin(schemes, eq(schemes.id, recurringPlans.schemeId))
    .where(eq(sipInstalments.status, stage === "QUEUED" ? "PAID" : "SUBMITTED"))
    .limit(200);
  const out: Open[] = [];
  for (const { o, s, folio } of lines) {
    const sell = o.orderType === "REDEMPTION";
    out.push({
      kind: "order",
      id: o.id,
      basketId: o.basketId,
      status: o.exchangeStatus,
      exchange: {
        orderNumber: o.orderNumber,
        schemeCode: s.amfiCode,
        side: sell ? "SELL" : "BUY",
        amount: o.amount === null ? null : Number(o.amount),
        units: o.units === null ? null : Number(o.units),
        folioNumber: folio ?? (sell ? null : await folioFor(deps.db, o.investorId, s.amcId)),
        investorId: o.investorId,
      },
    });
  }
  for (const { i, s } of due) {
    out.push({ kind: "instalment", id: i.id, basketId: null, status: i.status, exchange: { orderNumber: i.orderNumber, schemeCode: s.amfiCode, side: "BUY", amount: Number(i.amount), units: null, folioNumber: await folioFor(deps.db, i.investorId, s.amcId), investorId: i.investorId } });
  }
  return out;
}

async function setStage(deps: Deps, o: Open, from: "QUEUED" | "SUBMITTED", to: "QUEUED" | "SUBMITTED" | "ACCEPTED", exchangeRefId?: string): Promise<boolean> {
  const ref = exchangeRefId ? { exchangeRefId } : {};
  if (o.kind === "order") {
    return affected(await deps.db.update(orders).set({ exchangeStatus: to, ...ref }).where(and(eq(orders.id, o.id), eq(orders.exchangeStatus, from)))) === 1;
  }
  const name = (s: string) => (s === "QUEUED" ? ("PAID" as const) : ("SUBMITTED" as const));
  return affected(await deps.db.update(sipInstalments).set({ status: name(to), ...ref }).where(and(eq(sipInstalments.id, o.id), eq(sipInstalments.status, name(from))))) === 1;
}

/** Sends every paid order that has not been sent yet. */
export async function submitQueued(deps: Deps): Promise<void> {
  for (const o of await openOrders(deps, "QUEUED")) {
    // Only the caller that claims the order sends it.
    if (!(await setStage(deps, o, "QUEUED", "SUBMITTED"))) continue;
    try {
      const r = await deps.providers.exchange.submit(o.exchange);
      if (r.status === "REJECTED") {
        await applyRejection(deps, o.exchange.orderNumber, r.reason ?? "The exchange rejected this order.");
        if (deps.providers.exchange.paymentAfterOrder && o.basketId) await payForBasket(deps, o.basketId); // cancels the payment
      } else {
        await setStage(deps, o, "SUBMITTED", "ACCEPTED", r.exchangeRef);
        // The money follows the order. Pays once every order of the basket has its exchange number.
        if (deps.providers.exchange.paymentAfterOrder && o.basketId) await payForBasket(deps, o.basketId);
      }
    } catch (err) {
      logFailure(`sending order ${o.exchange.orderNumber}`, err);
      // Sent again later under the same order number, which the exchange must treat as one order.
      await setStage(deps, o, "SUBMITTED", "QUEUED");
    }
  }
}

/** Asks the exchange about every open order. */
export async function pollOrders(deps: Deps): Promise<void> {
  for (const o of await openOrders(deps, "SENT")) {
    try {
      const r = await deps.providers.exchange.status(o.exchange);
      if (r.status === "PENDING" && o.kind === "order") {
        // Keeps the page for confirming with the fund house, and drops it once the exchange no longer asks.
        await deps.db.update(orders).set({ authUrl: r.authUrl ?? null }).where(eq(orders.id, o.id));
      }
      if (r.status === "REJECTED") await applyRejection(deps, o.exchange.orderNumber, r.reason);
      if (r.status === "ALLOTTED") await applyAllotment(deps, o.exchange.orderNumber, "EXCHANGE", r.allotment);
    } catch (err) {
      logFailure(`checking order ${o.exchange.orderNumber}`, err);
    }
  }
}

async function planOf(tx: Tx, planId: number) {
  const [plan] = await tx.select({ schemeId: recurringPlans.schemeId, goalId: recurringPlans.goalId }).from(recurringPlans).where(eq(recurringPlans.id, planId));
  return plan;
}

async function refreshBasket(tx: Tx, basketId: number) {
  const lines = await tx.select({ status: orders.exchangeStatus }).from(orders).where(eq(orders.basketId, basketId));
  if (lines.some((l) => ["QUEUED", "SUBMITTED", "ACCEPTED"].includes(l.status))) return;
  await tx.update(orderBaskets).set({ status: lines.some((l) => l.status === "ALLOTTED") ? "SUCCESSFUL" : "FAILED" }).where(eq(orderBaskets.id, basketId));
}

async function findByNumber(tx: Tx, orderNumber: string) {
  const [order] = await tx.select().from(orders).where(eq(orders.orderNumber, orderNumber)).for("update");
  if (order) return { order };
  const [instalment] = await tx.select().from(sipInstalments).where(eq(sipInstalments.orderNumber, orderNumber)).for("update");
  if (instalment) return { instalment };
  throw new Error("Unknown order number");
}

export async function applyRejection(deps: Deps, orderNumber: string, reason: string): Promise<void> {
  await deps.db.transaction(async (tx) => {
    const { order, instalment } = await findByNumber(tx, orderNumber);
    const text = reason.slice(0, 500);
    const status = order?.exchangeStatus ?? instalment!.status;
    if (status === "ALLOTTED") throw new Error(`Order ${orderNumber} already has units and cannot be rejected`);
    if (order) {
      await tx.update(orders).set({ exchangeStatus: "REJECTED", rejectionReason: text }).where(eq(orders.id, order.id));
      if (order.basketId) await refreshBasket(tx, order.basketId);
    } else {
      await tx.update(sipInstalments).set({ status: "FAILED", failureReason: text }).where(eq(sipInstalments.id, instalment!.id));
    }
  });
}

/** Records confirmed units. This is the only code that changes a holding. */
export async function applyAllotment(deps: Deps, orderNumber: string, source: string, a: Allotment): Promise<void> {
  if (!(a.units > 0 && a.nav > 0 && a.amount > 0)) throw new Error("Allotment needs units, NAV and amount above zero");
  await deps.db.transaction(async (tx) => {
    const { order, instalment } = await findByNumber(tx, orderNumber);
    if ((order?.exchangeStatus ?? instalment!.status) === "ALLOTTED") return;
    const investorId = (order ?? instalment!).investorId;
    const plan = instalment ? await planOf(tx, instalment.planId) : null;
    const schemeId = order?.schemeId ?? plan!.schemeId;
    // One change at a time per investor, so two allotments cannot rebuild a holding from old data.
    await tx.select({ id: investorProfiles.id }).from(investorProfiles).where(eq(investorProfiles.id, investorId)).for("update");

    const [scheme] = await tx.select({ amcId: schemes.amcId }).from(schemes).where(eq(schemes.id, schemeId));
    const folioKey = and(eq(folios.amcId, scheme.amcId), eq(folios.folioNumber, a.folioNumber));
    await tx.insert(folios).values({ folioNumber: a.folioNumber, amcId: scheme.amcId, investorId }).onConflictDoNothing();
    const [folio] = await tx.select().from(folios).where(folioKey);
    if (folio.investorId !== investorId) throw new Error(`Folio for order ${orderNumber} belongs to another investor`);

    try {
      await tx.insert(transactions).values({
        investorId,
        folioId: folio.id,
        schemeId,
        orderId: order?.id ?? null,
        sipInstalmentId: instalment?.id ?? null,
        goalId: order?.goalId ?? plan?.goalId ?? null,
        type: instalment ? "SIP" : order!.orderType === "REDEMPTION" ? "REDEMPTION" : "PURCHASE",
        tradeDate: a.tradeDate,
        amount: a.amount.toFixed(2),
        units: a.units.toFixed(4),
        nav: a.nav.toFixed(4),
        source,
        sourceRef: a.sourceRef,
      });
    } catch (err) {
      if (isDuplicate(err)) throw new Error(`Allotment ${a.sourceRef} was already used for another order`);
      throw err;
    }
    await rebuildHolding(tx, { investorId, folioId: folio.id, schemeId });
    if (order) {
      await tx
        .update(orders)
        .set({ exchangeStatus: "ALLOTTED", folioId: folio.id, allottedUnits: a.units.toFixed(4), allottedNav: a.nav.toFixed(4), allottedAmount: a.amount.toFixed(2), allottedOn: a.tradeDate })
        .where(eq(orders.id, order.id));
      if (order.basketId) await refreshBasket(tx, order.basketId);
    } else {
      await tx.update(sipInstalments).set({ status: "ALLOTTED" }).where(eq(sipInstalments.id, instalment!.id));
    }
  });
}

export const toTxn = (t: typeof transactions.$inferSelect): Txn => ({ id: t.id, type: t.type, tradeDate: t.tradeDate, amount: Number(t.amount), units: Number(t.units), nav: Number(t.nav), goalId: t.goalId });

async function rebuildHolding(tx: Tx, key: { investorId: number; folioId: number; schemeId: number }) {
  const rows = await tx.select().from(transactions).where(and(eq(transactions.folioId, key.folioId), eq(transactions.schemeId, key.schemeId)));
  const txns = rows.map(toTxn);
  const position = buildPosition(txns);
  const [scheme] = await tx.select({ code: schemes.amfiCode }).from(schemes).where(eq(schemes.id, key.schemeId));
  const live = await getScheme(scheme.code);
  const latest = [...txns].sort((x, y) => x.tradeDate.localeCompare(y.tradeDate)).at(-1)!;
  const nav = live?.nav ?? latest.nav;
  const value = round2(position.units * nav);
  const rate = xirr([...flowsOf(txns), { date: live?.navDate ?? latest.tradeDate, amount: value }]);
  const set = {
    investorId: key.investorId,
    units: position.units.toFixed(4),
    investedValue: position.cost.toFixed(2),
    currentValue: value.toFixed(2),
    averageNav: position.units > 0 ? (position.cost / position.units).toFixed(4) : null,
    xirr: rate === null ? null : rate.toFixed(2),
    lastNav: nav.toFixed(4),
    lastSyncedAt: new Date(),
  };
  await tx.insert(holdings).values({ ...key, ...set }).onConflictDoUpdate({ target: [holdings.folioId, holdings.schemeId], set });
}

/** Retries payments that have no final answer yet. */
export async function pollPayments(deps: Deps): Promise<void> {
  const rows = await deps.db.select({ id: payments.id }).from(payments).where(eq(payments.status, "PENDING")).limit(200);
  for (const { id } of rows) await startPayment(deps, id);
}
