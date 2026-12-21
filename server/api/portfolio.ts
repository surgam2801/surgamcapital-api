import { and, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { Router, type Request } from "express";
import { z } from "zod";
import { folios, holdings, recurringPlans, schemes, targetAllocations, transactions } from "../../drizzle/schema";
import type { NavPoint, Scheme } from "../../shared/mf/types";
import { getScheme } from "../mf/amfi";
import { navHistory } from "../mf/history";
import { me, requireAuth, type Identity } from "./auth";
import { addDays, addMonths, daysBetween, isRealDate, istDate } from "./dates";
import type { Deps } from "./deps";
import { assetClass, categoryName, pointOn } from "./fundData";
import { handle, idParam, invalid, notFound, pageOf, pageQuery, parse } from "./http";
import { visibleMembers, type Member } from "./investors";
import { buildPosition, flowsOf, round2, xirr, type Position, type Txn } from "./positions";
import { toTxn } from "./settlement";
import { nextAmount } from "./sips";

export type Held = {
  holdingId: number;
  member: Member;
  schemeRow: typeof schemes.$inferSelect;
  live: Scheme | null;
  folio: string;
  txns: Txn[];
  position: Position;
  nav: number;
  navDate: string;
  value: number;
};

/** The members to include: one when asked for, otherwise everyone the investor may see. */
async function scope(deps: Deps, id: Identity, memberId?: string): Promise<Member[]> {
  const members = await visibleMembers(deps, id);
  if (!memberId) return members;
  const one = members.find((m) => String(m.investorId) === memberId);
  if (!one) throw notFound("That family member");
  return [one];
}

/** Every fund these people hold or have held, valued at the latest NAV. */
export async function loadHeld(deps: Deps, members: Member[], holdingId?: number): Promise<Held[]> {
  const rows = await deps.db
    .select({ h: holdings, s: schemes, f: folios })
    .from(holdings)
    .innerJoin(schemes, eq(schemes.id, holdings.schemeId))
    .innerJoin(folios, eq(folios.id, holdings.folioId))
    .where(and(inArray(folios.investorId, members.map((m) => m.investorId)), holdingId ? eq(holdings.id, holdingId) : undefined));
  if (!rows.length) return [];
  const all = await deps.db.select().from(transactions).where(inArray(transactions.folioId, [...new Set(rows.map((r) => r.f.id))]));
  return Promise.all(
    rows.map(async ({ h, s, f }) => {
      const txns = all.filter((t) => t.folioId === h.folioId && t.schemeId === h.schemeId).map(toTxn);
      const position = buildPosition(txns);
      const live = await getScheme(s.amfiCode);
      const nav = live?.nav ?? Number(h.lastNav ?? 0);
      const navDate = live?.navDate ?? istDate(h.lastSyncedAt ?? h.updatedAt);
      return { holdingId: h.id, member: members.find((m) => m.investorId === f.investorId)!, schemeRow: s, live, folio: f.folioNumber, txns, position, nav, navDate, value: round2(position.units * nav) };
    }),
  );
}

async function activeSips(deps: Deps, members: Member[]) {
  return deps.db
    .select()
    .from(recurringPlans)
    .where(and(inArray(recurringPlans.investorId, members.map((m) => m.investorId)), eq(recurringPlans.planType, "SIP"), eq(recurringPlans.status, "ACTIVE")));
}

const pct = (part: number, whole: number) => (whole > 0 ? round2((part / whole) * 100) : 0);
const rateOf = (held: Held[]) => xirr(held.flatMap((h) => [...flowsOf(h.txns), ...(h.value > 0 ? [{ date: h.navDate, amount: h.value }] : [])]));
const classOf = (h: Held) => (h.live ? assetClass(h.live) : "Other");

const memberQuery = z.object({ memberId: z.string().max(12).optional() });

function totals(held: Held[]) {
  const invested = round2(held.reduce((n, h) => n + h.position.cost, 0));
  const currentValue = round2(held.reduce((n, h) => n + h.value, 0));
  const gain = round2(currentValue - invested);
  return { currentValue, invested, gain, absoluteReturn: pct(gain, invested) };
}

async function summary(deps: Deps, req: Request) {
  const id = me(req);
  const members = await scope(deps, id, parse(memberQuery, req.query).memberId);
  const held = await loadHeld(deps, members);
  const sips = await activeSips(deps, members);
  return {
    ...totals(held),
    xirr: rateOf(held),
    monthlySip: sips.reduce((n, p) => n + nextAmount(p), 0),
    members: (await visibleMembers(deps, id)).map((m) => ({ memberId: String(m.investorId), name: m.name, relationship: m.relationship, self: m.self })),
    asOf: held.length ? held.map((h) => h.navDate).sort().at(-1)! : null,
  };
}

function holdingView(h: Held, sips: (typeof recurringPlans.$inferSelect)[]) {
  const gain = round2(h.value - h.position.cost);
  const sip = sips.find((p) => p.schemeId === h.schemeRow.id && p.investorId === h.member.investorId);
  return {
    id: String(h.holdingId),
    schemeId: h.schemeRow.amfiCode,
    schemeName: h.schemeRow.schemeName,
    amcName: h.live?.amc ?? null,
    category: h.live ? categoryName(h.live) : h.schemeRow.subCategory,
    assetClass: classOf(h),
    owner: h.member.name,
    memberId: String(h.member.investorId),
    value: h.value,
    invested: h.position.cost,
    gain,
    returnPct: pct(gain, h.position.cost),
    activeSip: sip ? { id: String(sip.id), amount: nextAmount(sip), nextInstalment: sip.nextRunDate } : null,
  };
}

async function list(deps: Deps, req: Request) {
  const q = parse(memberQuery.extend({ assetClass: z.string().max(32).optional(), sortBy: z.enum(["value", "return"]).default("value") }), req.query);
  const members = await scope(deps, me(req), q.memberId);
  const held = (await loadHeld(deps, members)).filter((h) => h.position.units > 0 && (!q.assetClass || classOf(h) === q.assetClass));
  const sips = await activeSips(deps, members);
  const items = held.map((h) => holdingView(h, sips)).sort((a, b) => (q.sortBy === "value" ? b.value - a.value : b.returnPct - a.returnPct));
  return { ...totals(held), items };
}

async function oneHeld(deps: Deps, req: Request, holdingId: number): Promise<{ held: Held; members: Member[] }> {
  const members = await scope(deps, me(req));
  const [held] = await loadHeld(deps, members, holdingId);
  if (!held) throw notFound("That holding");
  return { held, members };
}

async function detail(deps: Deps, req: Request) {
  const { held: h, members } = await oneHeld(deps, req, idParam(req, "That holding"));
  return {
    ...holdingView(h, await activeSips(deps, members)),
    units: h.position.units,
    averageNav: h.position.units > 0 ? Math.round((h.position.cost / h.position.units) * 10_000) / 10_000 : null,
    latestNav: h.nav,
    navDate: h.navDate,
    xirr: rateOf([h]),
    folio: h.folio,
    plan: "Regular",
    option: "Growth",
  };
}

// ---------------------------------------------------------------------------
// Chart: invested amount and value over time
// ---------------------------------------------------------------------------

const RANGE = { "1M": 1, "3M": 3, "6M": 6, "1Y": 12, "3Y": 36, "5Y": 60, ALL: 0 } as const;
const MAX_POINTS = 120;

/** Up to MAX_POINTS dates, evenly spaced, always with both ends. */
export function dateGrid(from: string, to: string): string[] {
  const days = daysBetween(from, to);
  if (days <= 0) return [to];
  const steps = Math.min(days, MAX_POINTS - 1);
  return Array.from({ length: steps + 1 }, (_, i) => addDays(from, Math.round((i * days) / steps)));
}

export function valueOn(h: Pick<Held, "txns" | "nav" | "navDate">, series: NavPoint[], date: string): { invested: number; value: number } {
  const until = h.txns.filter((t) => t.tradeDate <= date);
  if (!until.length) return { invested: 0, value: 0 };
  const p = buildPosition(until);
  // Without history, use the NAV of the last trade rather than leave a hole in the chart.
  const lastTrade = [...until].sort((a, b) => a.tradeDate.localeCompare(b.tradeDate)).at(-1)!;
  const nav = date >= h.navDate ? h.nav : (pointOn(series, date)?.nav ?? lastTrade.nav);
  return { invested: p.cost, value: p.units * nav };
}

async function performance(deps: Deps, req: Request) {
  const q = parse(memberQuery.extend({ range: z.enum(["1M", "3M", "6M", "1Y", "3Y", "5Y", "ALL"]).default("1Y"), holdingId: z.string().regex(/^\d{1,9}$/, "That holding was not found.").optional() }), req.query);
  const held = q.holdingId ? [(await oneHeld(deps, req, Number(q.holdingId))).held] : await loadHeld(deps, await scope(deps, me(req), q.memberId));
  if (!held.length) return { points: [] };
  const today = istDate(deps.now());
  const first = held.flatMap((h) => h.txns.map((t) => t.tradeDate)).sort()[0];
  const start = q.range === "ALL" ? first : addMonths(today, -RANGE[q.range]);
  const series = await Promise.all(held.map((h) => navHistory(h.schemeRow.amfiCode)));
  return {
    points: dateGrid(start > first ? start : first, today).map((date) => {
      const parts = held.map((h, i) => valueOn(h, series[i], date));
      return { date, invested: round2(parts.reduce((n, p) => n + p.invested, 0)), value: round2(parts.reduce((n, p) => n + p.value, 0)) };
    }),
  };
}

async function allocation(deps: Deps, req: Request) {
  const q = parse(memberQuery.extend({ by: z.enum(["ASSET_CLASS", "CATEGORY", "AMC", "SCHEME"]).default("ASSET_CLASS") }), req.query);
  const id = me(req);
  const held = (await loadHeld(deps, await scope(deps, id, q.memberId))).filter((h) => h.value > 0);
  const nameOf = (h: Held) => ({ ASSET_CLASS: classOf(h), CATEGORY: h.live ? categoryName(h.live) : (h.schemeRow.subCategory ?? "Other"), AMC: h.live?.amc ?? "Other", SCHEME: h.schemeRow.schemeName })[q.by];
  const groups = new Map<string, number>();
  for (const h of held) groups.set(nameOf(h), (groups.get(nameOf(h)) ?? 0) + h.value);
  const total = held.reduce((n, h) => n + h.value, 0);
  const target = await deps.db.select().from(targetAllocations).where(eq(targetAllocations.investorId, id.investorId));
  return {
    items: [...groups].map(([name, value]) => ({ name, value: round2(value), pct: pct(value, total) })).sort((a, b) => b.value - a.value),
    // Empty until an advisor sets a target. The app should hide the rebalance banner then.
    targetMix: target.length ? target.map((t) => ({ assetClass: t.assetClass, targetPct: Number(t.targetPct) })) : null,
  };
}

async function history(deps: Deps, req: Request) {
  const q = parse(memberQuery.merge(pageQuery).extend({ type: z.enum(["PURCHASE", "SIP", "REDEMPTION", "SWITCH_IN", "SWITCH_OUT"]).optional(), from: z.string().optional(), to: z.string().optional() }), req.query);
  for (const d of [q.from, q.to]) if (d && !isRealDate(d)) throw invalid("Dates must look like 2026-01-31.");
  const members = await scope(deps, me(req), q.memberId);
  const where = and(
    inArray(folios.investorId, members.map((m) => m.investorId)),
    q.type ? eq(transactions.type, q.type) : undefined,
    q.from ? gte(transactions.tradeDate, q.from) : undefined,
    q.to ? lte(transactions.tradeDate, q.to) : undefined,
  );
  const [{ total }] = await deps.db.select({ total: sql<number>`count(*)` }).from(transactions).innerJoin(folios, eq(folios.id, transactions.folioId)).where(where);
  const rows = await deps.db
    .select({ t: transactions, investorId: folios.investorId, name: schemes.schemeName, code: schemes.amfiCode })
    .from(transactions)
    .innerJoin(folios, eq(folios.id, transactions.folioId))
    .innerJoin(schemes, eq(schemes.id, transactions.schemeId))
    .where(where)
    .orderBy(desc(transactions.tradeDate), desc(transactions.id))
    .limit(q.size)
    .offset(q.page * q.size);
  const items = rows.map(({ t, investorId, name, code }) => ({
    id: String(t.id),
    date: t.tradeDate,
    schemeId: code,
    schemeName: name,
    memberId: String(investorId),
    type: t.type,
    amount: Number(t.amount),
    units: Number(t.units),
    nav: Number(t.nav),
    status: "CONFIRMED", // only confirmed units are ever stored here
  }));
  return pageOf(items, q.page, q.size, Number(total));
}

export function portfolioRouter(deps: Deps): Router {
  const r = Router();
  r.use(requireAuth(deps));
  r.get("/summary", handle((req) => summary(deps, req)));
  r.get("/holdings", handle((req) => list(deps, req)));
  r.get("/holdings/:id", handle((req) => detail(deps, req)));
  r.get("/performance", handle((req) => performance(deps, req)));
  r.get("/allocation", handle((req) => allocation(deps, req)));
  r.get("/transactions", handle((req) => history(deps, req)));
  return r;
}
