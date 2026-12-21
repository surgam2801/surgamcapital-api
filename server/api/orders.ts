import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { Router, type Request } from "express";
import { z } from "zod";
import { folios, holdings, investmentGoals, investorProfiles, orderBaskets, orders, otpChallenges, payments, recurringPlans, schemes, transactions, users } from "../../drizzle/schema";
import { getScheme } from "../mf/amfi";
import { audit, requestInfo, type RequestInfo } from "./audit";
import { me, requireAuth, type Identity } from "./auth";
import { capabilitiesOf } from "./capabilities";
import { canonical, reference, sha256 } from "./crypto";
import { addBusinessDays, addMonths, istDate, nextSipDate } from "./dates";
import { insertId, isDuplicate, type Tx } from "./db";
import type { Deps } from "./deps";
import { hasExchangeProfile, requireClientProfile } from "./exchangeProfile";
import { browseGroup, isExchangeTraded, schemeClass } from "./fundData";
import { schemeRow } from "./funds";
import { openGoals } from "./goals";
import { ApiError, handle, invalid, notFound, pageOf, pageQuery, parse } from "./http";
import { advisorFor, nomineeState, paymentOptions, requireKyc } from "./investors";
import { findChallenge, issueOtp, useOtp } from "./otp";
import { buildPosition, round2 } from "./positions";
import { OPEN, startPayment, submitQueued, toTxn } from "./settlement";

const MINIMUM = { SIP: 500, LUMPSUM: 1000 };
/** Below this no fund accepts a purchase. A fund's own minimum applies when we know it. */
const LINE_MINIMUM = 100;
const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;

const purchase = z.object({
  mode: z.enum(["SIP", "LUMPSUM"]),
  goalId: z.string().regex(/^\d{1,9}$/, "That goal was not found.").nullish(),
  lines: z
    .array(
      z.object({
        schemeId: z.string("This fund cannot be bought yet. Choose another fund.").min(1).max(32),
        amount: z.number().positive("Enter an amount for each fund.").max(100_000_000, "That amount is too large."),
      }),
    )
    .min(1, "Choose at least one fund.")
    .max(20, "An order can have up to 20 funds."),
  sipDay: z.number().int().min(1, "Choose a SIP date from 1 to 28.").max(28, "Choose a SIP date from 1 to 28.").optional(),
  annualStepUpPercent: z.number().min(0).max(50, "The yearly increase can be at most 50%.").default(0),
  paymentMethodId: z.string().max(40).optional(),
  payment: z.string().max(120).optional(), // label sent by app versions that do not know ids
});
const redemption = z
  .object({
    holdingId: z.string().regex(/^\d{1,9}$/, "That holding was not found."),
    amount: z.number().positive().optional(),
    units: z.number().positive().optional(),
    all: z.boolean().optional(),
  })
  .refine((r) => [r.amount !== undefined, r.units !== undefined, r.all === true].filter(Boolean).length === 1, "Choose an amount, a number of units, or everything.");
const confirmation = z.object({ otp: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code."), challengeId: z.string().max(64).optional() });

type Purchase = Awaited<ReturnType<typeof preparePurchase>>;
type Redemption = Awaited<ReturnType<typeof prepareRedemption>>;

// ---------------------------------------------------------------------------
// Checks. Run before the code is sent and again when the order is placed.
// ---------------------------------------------------------------------------

async function preparePurchase(deps: Deps, id: Identity, input: z.infer<typeof purchase>) {
  await requireKyc(deps.db, id.userId);
  await requireClientProfile(deps, id.investorId);
  const isSip = input.mode === "SIP";
  if (isSip && input.annualStepUpPercent > 0 && !capabilitiesOf(deps).sip.stepUp) throw invalid("A yearly increase is not available for SIPs right now. Start the SIP without it.");
  if (isSip && !input.sipDay) throw invalid("Choose a SIP date from 1 to 28.");
  if (new Set(input.lines.map((l) => l.schemeId)).size !== input.lines.length) throw invalid("Each fund can appear only once in an order.");

  const lines = [];
  for (const l of input.lines) {
    const row = await schemeRow(deps.db, l.schemeId);
    const live = await getScheme(l.schemeId);
    if (live && isExchangeTraded(live)) throw new ApiError(409, "SCHEME_CLOSED", `${row.schemeName} is an ETF. ETFs are bought on a stock exchange, not here.`);
    if (!live || !row.active || !row.purchaseAllowed || (isSip && !row.sipAllowed)) {
      throw new ApiError(409, "SCHEME_CLOSED", `${row.schemeName} is not open for ${isSip ? "SIPs" : "purchase"} right now.`);
    }
    const minimum = Number((isSip ? row.minSipAmount : row.minLumpsumAmount) ?? LINE_MINIMUM);
    if (l.amount < minimum) throw new ApiError(400, "BELOW_MINIMUM", `The minimum for ${row.schemeName} is ${rupees(minimum)}.`);
    lines.push({ schemeRowId: row.id, schemeId: l.schemeId, amount: round2(l.amount) });
  }
  const total = round2(lines.reduce((sum, l) => sum + l.amount, 0));
  if (total < MINIMUM[input.mode]) throw new ApiError(400, "BELOW_MINIMUM", `The minimum ${isSip ? "SIP" : "investment"} is ${rupees(MINIMUM[input.mode])}.`);

  const goalId = input.goalId ? Number(input.goalId) : null;
  if (goalId !== null) {
    const [goal] = await deps.db.select({ id: investmentGoals.id }).from(investmentGoals).where(openGoals(id.investorId, goalId));
    if (!goal) throw notFound("That goal");
  }

  const options = await paymentOptions(deps.db, id.investorId);
  const chosen = <T extends { id: string; label: string }>(list: T[]) => list.find((o) => (input.paymentMethodId ? o.id === input.paymentMethodId : o.label === input.payment));
  let pay: { id: string; bankAccountId: number; mandateId: number | null; method: (typeof payments.$inferSelect)["method"] };
  if (isSip) {
    if (!options.mandates.length) throw new ApiError(409, "MANDATE_REQUIRED", "Set up a bank mandate before you start a SIP.");
    const m = chosen(options.mandates);
    if (!m) throw invalid("Choose a bank mandate for this SIP.");
    if (m.maxAmount < total) throw new ApiError(409, "MANDATE_LIMIT", `This mandate allows up to ${rupees(m.maxAmount)} a month. Choose a smaller amount or another mandate.`);
    pay = m;
  } else {
    if (!options.methods.length) throw new ApiError(409, "BANK_ACCOUNT_REQUIRED", "Add a bank account before you invest.");
    const m = chosen(options.methods);
    if (!m) throw invalid("Choose how you want to pay.");
    pay = { ...m, mandateId: null };
  }
  const sipDay = isSip ? input.sipDay! : null;
  const stepUp = isSip ? input.annualStepUpPercent : 0;
  // Everything the investor is agreeing to. The code is valid for exactly this.
  const hash = sha256(canonical({ investor: id.investorId, mode: input.mode, goalId, sipDay, stepUp, pay: pay.id, lines: lines.map((l) => ({ schemeId: l.schemeId, amount: l.amount })) }));
  return { kind: "PURCHASE" as const, mode: input.mode, lines, total, goalId, pay, sipDay, stepUp, hash };
}

async function prepareRedemption(deps: Deps, id: Identity, input: z.infer<typeof redemption>) {
  await requireKyc(deps.db, id.userId);
  await requireClientProfile(deps, id.investorId);
  const [row] = await deps.db
    .select({ h: holdings, s: schemes })
    .from(holdings)
    .innerJoin(schemes, eq(schemes.id, holdings.schemeId))
    .innerJoin(folios, eq(folios.id, holdings.folioId))
    .where(and(eq(holdings.id, Number(input.holdingId)), eq(folios.investorId, id.investorId)));
  if (!row) throw notFound("That holding");
  const options = await paymentOptions(deps.db, id.investorId);
  if (!options.methods.length) throw new ApiError(409, "BANK_ACCOUNT_REQUIRED", "Add a verified bank account to receive the money.");
  const hash = sha256(canonical({ investor: id.investorId, redeem: input.holdingId, amount: input.amount, units: input.units, all: input.all === true }));
  return { kind: "REDEMPTION" as const, holding: row.h, scheme: row.s, input, hash };
}

/** Checks how many units can be sold now and returns the order's size. Runs inside a transaction. */
async function redemptionSize(deps: Deps, tx: Tx, r: Redemption) {
  const today = istDate(deps.now());
  const { folioId, schemeId } = r.holding;
  const txns = await tx.select().from(transactions).where(and(eq(transactions.folioId, folioId), eq(transactions.schemeId, schemeId)));
  const position = buildPosition(txns.map(toTxn));
  const live = await getScheme(r.scheme.amfiCode);
  const nav = live?.nav ?? Number(r.holding.lastNav);
  const elss = live ? browseGroup(live) === "ELSS" : schemeClass(r.scheme.subCategory ?? "") === "ELSS";
  const locked = elss ? position.lots.filter((l) => addMonths(l.date, 36) > today).reduce((n, l) => n + l.units, 0) : 0;
  const open = await tx
    .select({ units: orders.units, amount: orders.amount })
    .from(orders)
    .innerJoin(orderBaskets, eq(orderBaskets.id, orders.basketId))
    .where(and(eq(orders.folioId, folioId), eq(orders.schemeId, schemeId), eq(orderBaskets.mode, "REDEMPTION"), inArray(orders.exchangeStatus, OPEN)));
  const pending = open.reduce((n, o) => n + (o.units !== null ? Number(o.units) : Number(o.amount) / nav), 0);
  const free = Math.max(0, Math.floor((position.units - locked - pending + 1e-9) * 10_000) / 10_000);
  if (free <= 0) {
    const why = locked > 0 ? "These units are locked in for 3 years from the date you bought them." : "You have no units left to redeem in this fund.";
    throw new ApiError(409, "NOTHING_TO_REDEEM", why);
  }
  const { amount, units, all } = r.input;
  if ((units !== undefined && units > free) || (amount !== undefined && amount > free * nav)) {
    throw new ApiError(409, "NOT_ENOUGH_UNITS", `You can redeem up to ${free} units, worth about ${rupees(Math.floor(free * nav))}.`);
  }
  return amount !== undefined ? { amount: round2(amount).toFixed(2), units: null } : { amount: null, units: (units ?? free).toFixed(4), redeemAll: all === true };
}

// ---------------------------------------------------------------------------
// Placing
// ---------------------------------------------------------------------------

async function sendOrderOtp(deps: Deps, req: Request) {
  const id = me(req);
  const [user] = await deps.db.select({ mobile: users.mobile }).from(users).where(eq(users.id, id.userId));
  const body = (req.body ?? {}) as Record<string, unknown>;
  // The current app sends no body and expects only the masked number back. Its code is not tied
  // to one order, so this path should go once the app sends the order it is confirming.
  if (Object.keys(body).length === 0) {
    await requireKyc(deps.db, id.userId);
    const c = await issueOtp(deps, { purpose: "ORDER", mobile: user.mobile, userId: id.userId });
    return c.maskedDestination;
  }
  let hash: string;
  if ("holdingId" in body) {
    const r = await prepareRedemption(deps, id, parse(redemption, body));
    await deps.db.transaction((tx) => redemptionSize(deps, tx, r));
    hash = r.hash;
  } else {
    hash = (await preparePurchase(deps, id, parse(purchase, body))).hash;
  }
  return issueOtp(deps, { purpose: "ORDER", mobile: user.mobile, userId: id.userId, contextHash: hash });
}

type Basket = typeof orderBaskets.$inferSelect;

async function latestOpenEndedChallenge(deps: Deps, userId: number) {
  const [row] = await deps.db
    .select()
    .from(otpChallenges)
    .where(and(eq(otpChallenges.userId, userId), eq(otpChallenges.purpose, "ORDER"), isNull(otpChallenges.contextHash)))
    .orderBy(desc(otpChallenges.id))
    .limit(1);
  return row ?? null;
}

async function earlierOrder(deps: Deps, id: Identity, hash: string, by: { idempotencyKey: string } | { otpChallengeId: number }): Promise<Basket | null> {
  const match = "idempotencyKey" in by ? eq(orderBaskets.idempotencyKey, by.idempotencyKey) : eq(orderBaskets.otpChallengeId, by.otpChallengeId);
  const [b] = await deps.db.select().from(orderBaskets).where(and(eq(orderBaskets.investorId, id.investorId), match));
  if (!b) return null;
  if (b.requestHash !== hash) throw new ApiError(409, "IDEMPOTENCY_CONFLICT", "This request was already used for a different order.");
  return b;
}

/** Sending the same request again returns the first order, so a lost reply never invests twice. */
async function confirm(deps: Deps, req: Request, order: Purchase | Redemption): Promise<Basket> {
  const id = me(req);
  const { hash } = order;
  const c = parse(confirmation, req.body);
  const header = req.headers["idempotency-key"];
  if (header !== undefined && (typeof header !== "string" || !/^[\x21-\x7e]{8,100}$/.test(header))) throw invalid("Idempotency-Key must be 8 to 100 characters.");
  if (header) {
    const earlier = await earlierOrder(deps, id, hash, { idempotencyKey: `key:${header}` });
    if (earlier) return earlier;
  }

  const challenge = c.challengeId ? await findChallenge(deps, c.challengeId) : await latestOpenEndedChallenge(deps, id.userId);
  if (!challenge || challenge.userId !== id.userId) throw new ApiError(400, "OTP_EXPIRED", "That verification code has expired. Request a new one.");
  if (challenge.consumedAt) {
    const earlier = await earlierOrder(deps, id, hash, { otpChallengeId: challenge.id });
    if (earlier) return earlier;
  }
  if (challenge.contextHash && challenge.contextHash !== hash) throw new ApiError(400, "OTP_ORDER_MISMATCH", "The order changed after the code was sent. Request a new code.");
  await useOtp(deps, challenge, ["ORDER"], c.otp);

  const idempotencyKey = header ? `key:${header}` : `otp:${challenge.publicId}`;
  try {
    return await create(deps, id, order, { otpChallengeId: challenge.id, idempotencyKey }, requestInfo(req));
  } catch (err) {
    const earlier = isDuplicate(err) ? await earlierOrder(deps, id, hash, { idempotencyKey }) : null;
    if (earlier) return earlier;
    throw err;
  }
}

async function create(deps: Deps, id: Identity, order: Purchase | Redemption, keys: { otpChallengeId: number; idempotencyKey: string }, info: RequestInfo): Promise<Basket> {
  const now = deps.now();
  const today = istDate(now);
  const { partnerId } = await advisorFor(deps, id.investorId);
  const ref = reference("SC-ORD");
  // The app has no risk questionnaire yet, so suitability is recorded as not assessed.
  const common = { approvalStatus: "APPROVED" as const, approvedAt: now, approvalChannel: "SMS_OTP" as const, suitabilityStatus: "NOT_ASSESSED" as const };

  const placed = await deps.db.transaction(async (tx) => {
    const head = { ...keys, reference: ref, investorId: id.investorId, partnerId, requestHash: order.hash, euinDeclared: false, otpVerifiedAt: now };
    let basketId: number;
    let paymentId: number | null = null;
    if (order.kind === "REDEMPTION") {
      // Locked, so two redemptions cannot both claim the same units.
      await tx.select({ id: investorProfiles.id }).from(investorProfiles).where(eq(investorProfiles.id, id.investorId)).for("update");
      const size = await redemptionSize(deps, tx, order);
      const payoutDays = schemeClass(order.scheme.subCategory ?? "") === "Liquid" ? 1 : 3;
      basketId = insertId(await tx.insert(orderBaskets).values({ ...head, mode: "REDEMPTION", totalAmount: size.amount, status: "PROCESSING", expectedPayoutOn: addBusinessDays(today, payoutDays) }).returning({ id: orderBaskets.id }));
      await tx.insert(orders).values({ ...common, ...size, orderNumber: `${ref}-1`, basketId, schemeId: order.scheme.id, folioId: order.holding.folioId });
    } else {
      const isSip = order.mode === "SIP";
      const firstDebitOn = isSip ? nextSipDate(order.sipDay!, today) : today;
      basketId = insertId(
        await tx.insert(orderBaskets).values({ ...head, mode: order.mode, goalId: order.goalId, totalAmount: order.total.toFixed(2), status: isSip ? "SUCCESSFUL" : "PENDING", firstDebitOn }).returning({ id: orderBaskets.id }),
      );
      for (const [i, line] of order.lines.entries()) {
        const orderId = insertId(
          await tx.insert(orders).values({
            ...common,
            orderNumber: `${ref}-${i + 1}`,
            basketId,
            schemeId: line.schemeRowId,
            amount: line.amount.toFixed(2),
            exchangeStatus: isSip ? "SUBMITTED" : "QUEUED", // a SIP order only registers the plan
          }).returning({ id: orders.id }),
        );
        if (isSip) {
          await tx.insert(recurringPlans).values({
            planType: "SIP",
            orderId,
            goalId: order.goalId,
            investorId: id.investorId,
            partnerId,
            schemeId: line.schemeRowId,
            mandateId: order.pay.mandateId!,
            executionDay: order.sipDay!,
            amount: line.amount.toFixed(2),
            ...(order.stepUp > 0 ? { stepUpPct: order.stepUp.toFixed(2), stepUpFrequency: "YEARLY" as const } : {}),
            startDate: firstDebitOn,
            nextRunDate: firstDebitOn,
            status: "ACTIVE",
          });
        }
      }
      if (!isSip) {
        paymentId = insertId(
          await tx.insert(payments).values({ reference: `${ref}-PAY`, investorId: id.investorId, basketId, bankAccountId: order.pay.bankAccountId, method: order.pay.method, amount: order.total.toFixed(2) }).returning({ id: payments.id }),
        );
      }
    }
    await audit(tx, id, "ORDER_PLACED", "ORDER", basketId, { hash: order.hash }, info);
    return { basketId, paymentId };
  });

  // The order is saved. A failure from here on is retried by the background job.
  try {
    // Some exchanges want the order before the money; then sending the order starts the payment.
    if (placed.paymentId && !deps.providers.exchange.paymentAfterOrder) await startPayment(deps, placed.paymentId);
    else if (placed.paymentId || order.kind === "REDEMPTION") await submitQueued(deps);
  } catch (err) {
    console.error(`[api/v1] order ${ref} will be retried: ${(err as Error).message}`);
  }
  const [basket] = await deps.db.select().from(orderBaskets).where(eq(orderBaskets.id, placed.basketId));
  return basket;
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

/** The exchange has accepted an order once it gave it a number. A SIP order only registers the plan, so it is accepted at once. */
const lineStatus = (b: Basket, o: typeof orders.$inferSelect) => (o.exchangeStatus === "SUBMITTED" && (o.exchangeRefId || b.mode === "SIP") ? "ACCEPTED" : o.exchangeStatus);

async function views(deps: Deps, baskets: Basket[]) {
  if (!baskets.length) return [];
  const ids = baskets.map((b) => b.id);
  const lines = await deps.db.select({ o: orders, s: schemes }).from(orders).innerJoin(schemes, eq(schemes.id, orders.schemeId)).where(inArray(orders.basketId, ids)).orderBy(orders.id);
  const pays = await deps.db.select().from(payments).where(inArray(payments.basketId, ids));
  const goalIds = baskets.flatMap((b) => (b.goalId ? [b.goalId] : []));
  const goals = goalIds.length ? await deps.db.select({ id: investmentGoals.id, name: investmentGoals.name }).from(investmentGoals).where(inArray(investmentGoals.id, goalIds)) : [];
  const n = (v: string | null) => (v === null ? null : Number(v));
  return baskets.map((b) => {
    const pay = pays.find((p) => p.basketId === b.id);
    return {
      reference: b.reference,
      mode: b.mode,
      status: b.status,
      amount: n(b.totalAmount),
      goalId: b.goalId ? String(b.goalId) : null,
      goalName: goals.find((g) => g.id === b.goalId)?.name ?? null,
      firstDebit: b.firstDebitOn,
      expectedPayoutDate: b.expectedPayoutOn,
      createdAt: b.createdAt.toISOString(),
      payment: pay ? { status: pay.status, method: pay.method, url: pay.status === "PENDING" ? pay.paymentUrl : null, failureReason: pay.failureReason } : null,
      lines: lines
        .filter((l) => l.o.basketId === b.id)
        .map(({ o, s }) => ({
          schemeId: s.amfiCode,
          schemeName: s.schemeName,
          amount: n(o.amount),
          units: n(o.units),
          status: lineStatus(b, o),
          reason: o.rejectionReason,
          allottedUnits: n(o.allottedUnits),
          allottedNav: n(o.allottedNav),
          allottedAmount: n(o.allottedAmount),
          allottedOn: o.allottedOn,
          // Where to confirm the order with the fund house, while it waits for that.
          authUrl: o.exchangeStatus === "SUBMITTED" ? o.authUrl : null,
        })),
    };
  });
}

const NOT_SET_UP = "Not set up yet";

/** What the connected exchange allows, so the app shows only choices that will work. */
async function exchangeSetup(deps: Deps, id: Identity) {
  const c = capabilitiesOf(deps);
  return {
    profileRequired: c.requiresClientProfile,
    profileComplete: !c.requiresClientProfile || (await hasExchangeProfile(deps.db, id.investorId)),
    payAfterOrder: c.paymentAfterOrder,
    sip: c.sip,
    mandateTypes: c.mandateTypes,
  };
}

async function setup(deps: Deps, id: Identity) {
  const options = await paymentOptions(deps.db, id.investorId);
  const advisor = await advisorFor(deps, id.investorId);
  const nominee = await nomineeState(deps.db, id.investorId);
  const first = nominee.nominees[0];
  const more = nominee.nominees.length - 1;
  // The current app reads the plain text lists and crashes when one is empty, so an empty list
  // carries a label. Placing an order with that label is refused. New code should use the options.
  const labels = (list: { label: string }[]) => (list.length ? list.map((o) => o.label) : [NOT_SET_UP]);
  return {
    sipMandates: labels(options.mandates),
    paymentMethods: labels(options.methods),
    sipMandateOptions: options.mandates.map((m) => ({ id: m.id, label: m.label, maxAmount: m.maxAmount })),
    paymentMethodOptions: options.methods.map((m) => ({ id: m.id, label: m.label })),
    nominee: first ? `${first.fullName} (${first.relationship.toLowerCase()})${more > 0 ? ` and ${more} more` : ""}` : nominee.optedOut ? "Opted out" : "Not added",
    advisorName: advisor.name,
    advisorArn: advisor.arn,
    minimums: MINIMUM,
    exchange: await exchangeSetup(deps, id),
  };
}

export function investRouter(deps: Deps): Router {
  const r = Router();
  r.get("/setup", requireAuth(deps), handle((req) => setup(deps, me(req))));
  return r;
}

export function ordersRouter(deps: Deps): Router {
  const r = Router();
  r.use(requireAuth(deps));
  const one = async (b: Basket) => (await views(deps, [b]))[0];
  r.post("/otp", handle((req) => sendOrderOtp(deps, req)));
  r.post("/", handle(async (req) => {
    const order = await preparePurchase(deps, me(req), parse(purchase, req.body));
    return one(await confirm(deps, req, order));
  }));
  r.post("/redemptions", handle(async (req) => {
    const order = await prepareRedemption(deps, me(req), parse(redemption, req.body));
    return one(await confirm(deps, req, order));
  }));
  r.get("/", handle(async (req) => {
    const q = parse(pageQuery.extend({ status: z.enum(["PENDING", "PROCESSING", "SUCCESSFUL", "FAILED"]).optional() }), req.query);
    const where = and(eq(orderBaskets.investorId, me(req).investorId), q.status ? eq(orderBaskets.status, q.status) : undefined);
    const [{ total }] = await deps.db.select({ total: sql<number>`count(*)` }).from(orderBaskets).where(where);
    const rows = await deps.db.select().from(orderBaskets).where(where).orderBy(desc(orderBaskets.id)).limit(q.size).offset(q.page * q.size);
    return pageOf(await views(deps, rows), q.page, q.size, Number(total));
  }));
  r.get("/:reference", handle(async (req) => {
    const [b] = await deps.db.select().from(orderBaskets).where(and(eq(orderBaskets.reference, String(req.params.reference)), eq(orderBaskets.investorId, me(req).investorId)));
    if (!b) throw notFound("That order");
    return one(b);
  }));
  return r;
}
