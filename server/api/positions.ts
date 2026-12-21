// Holdings worked out from confirmed transactions, first in first out. Pure maths, no database.
import { daysBetween } from "./dates";

export type Txn = { id: number; type: string; tradeDate: string; amount: number; units: number; nav: number; goalId: number | null };
export type Lot = { date: string; units: number; cost: number; nav: number; goalId: number | null };
export type Sale = { boughtOn: string; soldOn: string; units: number; cost: number; proceeds: number; gain: number; daysHeld: number };
export type Position = { lots: Lot[]; sales: Sale[]; units: number; cost: number };

const SELLS = new Set(["REDEMPTION", "SWITCH_OUT"]);
/** Money in the investor's hand: sales, and income a fund pays out (IDCW), which moves no units. */
const PAYS = new Set([...SELLS, "IDCW"]);
// Units are counted in ten-thousandths, so repeated sums stay exact.
const toTicks = (units: number) => Math.round(units * 10_000);
export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export function buildPosition(txns: Txn[]): Position {
  const sorted = txns.filter((t) => t.type !== "IDCW").sort((a, b) => a.tradeDate.localeCompare(b.tradeDate) || Number(SELLS.has(a.type)) - Number(SELLS.has(b.type)) || a.id - b.id);
  const lots: { date: string; ticks: number; cost: number; nav: number; goalId: number | null }[] = [];
  const sales: Sale[] = [];
  for (const t of sorted) {
    let ticks = toTicks(t.units);
    if (!SELLS.has(t.type)) {
      lots.push({ date: t.tradeDate, ticks, cost: t.amount, nav: t.nav, goalId: t.goalId });
      continue;
    }
    const total = ticks;
    while (ticks > 0) {
      const lot = lots[0];
      if (!lot) throw new Error("More units were sold than held");
      const take = Math.min(ticks, lot.ticks);
      const cost = take === lot.ticks ? lot.cost : (lot.cost * take) / lot.ticks;
      const proceeds = (t.amount * take) / total;
      sales.push({ boughtOn: lot.date, soldOn: t.tradeDate, units: take / 10_000, cost: round2(cost), proceeds: round2(proceeds), gain: round2(proceeds - cost), daysHeld: daysBetween(lot.date, t.tradeDate) });
      lot.ticks -= take;
      lot.cost -= cost;
      ticks -= take;
      if (lot.ticks === 0) lots.shift();
    }
  }
  return {
    lots: lots.map((l) => ({ date: l.date, units: l.ticks / 10_000, cost: l.cost, nav: l.nav, goalId: l.goalId })),
    sales,
    units: lots.reduce((n, l) => n + l.ticks, 0) / 10_000,
    cost: round2(lots.reduce((n, l) => n + l.cost, 0)),
  };
}

export type Flow = { date: string; amount: number };
/** Money in is negative and money out is positive. */
export const flowsOf = (txns: Txn[]): Flow[] => txns.map((t) => ({ date: t.tradeDate, amount: PAYS.has(t.type) ? t.amount : -t.amount }));

/** Yearly return in percent. Null when there is no answer, or under 30 days, where it misleads. */
export function xirr(flows: Flow[]): number | null {
  if (flows.length < 2 || !flows.some((f) => f.amount > 0) || !flows.some((f) => f.amount < 0)) return null;
  const start = flows.reduce((d, f) => (f.date < d ? f.date : d), flows[0].date);
  const points = flows.map((f) => ({ years: daysBetween(start, f.date) / 365, amount: f.amount }));
  if (Math.max(...points.map((p) => p.years)) * 365 < 30) return null;
  const value = (rate: number) => points.reduce((sum, p) => sum + p.amount / Math.pow(1 + rate, p.years), 0);
  let lo = -0.9999;
  let hi = 100;
  let atLo = value(lo);
  if (atLo * value(hi) > 0) return null;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    const atMid = value(mid);
    if (Math.abs(atMid) < 1e-7 || hi - lo < 1e-9) return round2(mid * 100);
    if (atLo * atMid < 0) hi = mid;
    else {
      lo = mid;
      atLo = atMid;
    }
  }
  return round2(((lo + hi) / 2) * 100);
}
