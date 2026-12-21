// Made-up numbers for what AMFI does not publish, and the price history the mock orders use.
// The same fund always gets the same numbers.
import { eq } from "drizzle-orm";
import { amcs, benchmarkIndexValues, schemeBenchmarks, schemeCommissionRates, schemes } from "../../drizzle/schema";
import type { NavPoint, Scheme } from "../../shared/mf/types";
import { addDays, addMonths } from "../api/dates";
import type { Db } from "../api/db";
import { assetClass, browseGroup, isExchangeTraded } from "../api/fundData";
import { schemeRow } from "../api/funds";
import { navHistory } from "../mf/history";

/** Repeatable random numbers from 0 to 1. */
export function random(seed: string): () => number {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

type Kind = "Equity" | "Index" | "Liquid" | "Debt" | "Hybrid" | "Gold" | "International" | "ELSS";
function kindOf(s: Scheme): Kind {
  const sub = s.subCategory.toLowerCase();
  if (browseGroup(s) === "ELSS") return "ELSS";
  const cls = assetClass(s);
  if (cls === "Debt") return /liquid|overnight|money market/.test(sub) ? "Liquid" : "Debt";
  if (cls === "Equity" && /index|etf/.test(sub)) return "Index";
  return cls === "Other" ? "Hybrid" : (cls as Kind);
}

// Growth a year, daily swing, riskometer, expense ratio range, trail commission range.
const PROFILE: Record<Kind, { growth: number; swing: number; risk: number; expense: [number, number]; trail: [number, number]; exitLoad: string; aim: string }> = {
  Equity: { growth: 0.13, swing: 0.009, risk: 6, expense: [1.55, 2.25], trail: [0.6, 1.1], exitLoad: "1% if redeemed within 1 year", aim: "long-term growth by investing mainly in company shares" },
  ELSS: { growth: 0.13, swing: 0.009, risk: 6, expense: [1.6, 2.2], trail: [0.6, 1.1], exitLoad: "Nil (units are locked in for 3 years)", aim: "long-term growth and a tax deduction under section 80C" },
  Index: { growth: 0.12, swing: 0.008, risk: 6, expense: [0.2, 0.65], trail: [0.1, 0.25], exitLoad: "Nil", aim: "returns close to those of its index, before costs" },
  International: { growth: 0.12, swing: 0.01, risk: 6, expense: [0.9, 1.6], trail: [0.3, 0.7], exitLoad: "1% if redeemed within 1 year", aim: "long-term growth from companies outside India" },
  Hybrid: { growth: 0.1, swing: 0.006, risk: 5, expense: [1.4, 2.1], trail: [0.5, 0.9], exitLoad: "1% if more than 10% of units are redeemed within 1 year", aim: "growth with smaller swings, from a mix of shares and bonds" },
  Gold: { growth: 0.11, swing: 0.007, risk: 5, expense: [0.3, 0.7], trail: [0.1, 0.3], exitLoad: "1% if redeemed within 15 days", aim: "returns close to the domestic price of gold and silver" },
  Debt: { growth: 0.07, swing: 0.0008, risk: 3, expense: [0.5, 1.2], trail: [0.2, 0.6], exitLoad: "Nil", aim: "steady income from bonds of good credit quality" },
  Liquid: { growth: 0.065, swing: 0.0001, risk: 2, expense: [0.15, 0.4], trail: [0.03, 0.1], exitLoad: "Small, falling charge for the first 6 days", aim: "easy access to money, with low risk" },
};

const MANAGERS = ["Asha Menon", "Vikram Rao", "Nisha Kulkarni", "Arjun Sethi", "Leena Thomas", "Sameer Joshi", "Divya Iyer", "Manish Bhatt"];
const BENCHMARKS: Record<string, string> = {
  MOCK_LARGE: "Large Cap 100 TRI", MOCK_LARGE_MID: "Large Midcap 250 TRI", MOCK_MID: "Midcap 150 TRI", MOCK_SMALL: "Smallcap 250 TRI", MOCK_BROAD: "Broad Market 500 TRI",
  MOCK_HYBRID: "Hybrid 65:35 Index", MOCK_LIQUID: "Liquid Debt Index", MOCK_DEBT: "Short Duration Debt Index", MOCK_GOLD: "Domestic Price of Gold", MOCK_WORLD: "World Equity TRI",
};
function benchmarkOf(s: Scheme, kind: Kind): string {
  const group = browseGroup(s) ?? "";
  if (kind === "Equity" || kind === "ELSS" || kind === "Index") {
    if (group === "Large Cap" || kind === "Index") return "MOCK_LARGE";
    return { "Large & Mid Cap": "MOCK_LARGE_MID", "Mid Cap": "MOCK_MID", "Small Cap": "MOCK_SMALL" }[group] ?? "MOCK_BROAD";
  }
  return { Hybrid: "MOCK_HYBRID", Gold: "MOCK_GOLD", International: "MOCK_WORLD", Liquid: "MOCK_LIQUID", Debt: "MOCK_DEBT" }[kind];
}

const between = (r: number, [lo, hi]: [number, number]) => lo + r * (hi - lo);

/** The text says "(sample)", so nobody takes these values for a fund house's own figures. */
function detailsOf(s: Scheme, today: string, open: boolean) {
  const r = random(`details:${s.code}`);
  const kind = kindOf(s);
  const p = PROFILE[kind];
  // AMFI gives out codes in order: roughly 100000 in 2003 to 154000 in 2026.
  const age = Math.min(1, Math.max(0, (Number(s.code.replace(/\D/g, "")) - 100_000) / 54_000));
  const inception = addDays("2003-01-01", Math.round(age * 8200) + Math.floor(r() * 90));
  const state = r();
  return {
    riskometerLevel: p.risk,
    expenseRatio: between(r(), p.expense).toFixed(3),
    aumCrore: (100 * Math.pow(500, r())).toFixed(2),
    minSipAmount: [100, 500, 500, 1000][Math.floor(r() * 4)].toFixed(2),
    minLumpsumAmount: [100, 500, 1000, 5000][Math.floor(r() * 4)].toFixed(2),
    fundManager: `${MANAGERS[Math.floor(r() * MANAGERS.length)]} (sample)`,
    inceptionDate: inception < today ? inception : addMonths(today, -12),
    exitLoad: p.exitLoad,
    investmentObjective: `Sample text. The scheme aims for ${p.aim}. There is no assurance that the objective will be met.`,
    detailsSource: "MOCK",
    detailsUpdatedAt: new Date(`${today}T00:00:00Z`),
    purchaseAllowed: open || state >= 0.02,
    sipAllowed: open || state >= 0.04,
  };
}

/** Fills the details, commission and index values of every fund. Funds in `open` stay buyable. */
export async function fillMarket(db: Db, list: Scheme[], open: Set<string>, today: string): Promise<void> {
  await db.transaction(async (tx) => {
    for (const s of list) {
      const row = await schemeRow(tx, s.code);
      await tx.update(schemes).set(detailsOf(s, today, open.has(s.code))).where(eq(schemes.id, row.id));
      const code = benchmarkOf(s, kindOf(s));
      await tx.insert(schemeBenchmarks).values({ schemeId: row.id, code, name: `${BENCHMARKS[code]} (sample)` });
      const trail = between(random(`trail:${s.code}`)(), PROFILE[kindOf(s)].trail);
      await tx.insert(schemeCommissionRates).values({ schemeId: row.id, trailPct: trail.toFixed(3), effectiveFrom: addMonths(today, -60) });
    }
    for (const a of await tx.select().from(amcs)) await tx.update(amcs).set({ rtaType: random(a.amcCode)() < 0.6 ? "CAMS" : "KFINTECH" }).where(eq(amcs.id, a.id));
  });
  const shape: Record<string, Kind> = { MOCK_HYBRID: "Hybrid", MOCK_LIQUID: "Liquid", MOCK_DEBT: "Debt", MOCK_GOLD: "Gold", MOCK_WORLD: "International" };
  for (const code of Object.keys(BENCHMARKS)) {
    const { growth, swing } = PROFILE[shape[code] ?? "Equity"];
    const points = walk(code, addMonths(today, -120), today, 10_000, growth, swing);
    for (let i = 0; i < points.length; i += 500) {
      await db.insert(benchmarkIndexValues).values(points.slice(i, i + 500).map((p) => ({ benchmarkCode: code, valueOn: p.date, closeValue: p.nav.toFixed(4) })));
    }
  }
}

/** A price for every weekday, ending at exactly `last`. */
export function walk(seed: string, from: string, to: string, last: number, growth: number, swing: number): NavPoint[] {
  const r = random(`walk:${seed}`);
  const daily = Math.log(1 + growth) / 261;
  const out: NavPoint[] = [];
  let level = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const dow = new Date(d).getUTCDay();
    if (dow === 0 || dow === 6) continue;
    level += daily + (r() + r() - 1) * 1.7 * swing;
    out.push({ date: d, nav: level });
  }
  const end = out.at(-1)?.nav ?? 0;
  return out.map((p) => ({ date: p.date, nav: Math.round(last * Math.exp(p.nav - end) * 10_000) / 10_000 }));
}

/**
 * The fund's real NAV on every day since `from`. Days the history service cannot give are made up,
 * joining on to the real ones.
 */
export async function pricesSince(s: Scheme, from: string, waitMs = 50_000): Promise<{ series: NavPoint[]; real: boolean }> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<NavPoint[]>((resolve) => (timer = setTimeout(() => resolve([]), waitMs)));
  // The free history service times out now and then, so it gets a second chance.
  const twice = navHistory(s.code).then((first) => (first.length ? first : navHistory(s.code)));
  const found = await Promise.race([twice, late]);
  clearTimeout(timer);
  const { growth, swing } = PROFILE[kindOf(s)];
  // Generated history for sample funds does not end at their NAV, so it is not used.
  const usable = found.length > 0 && Math.abs(found.at(-1)!.nav / s.nav - 1) < 0.1;
  const series = usable ? found.filter((p) => p.date <= s.navDate) : walk(s.code, from, s.navDate, s.nav, growth, swing);
  if (series.at(-1)!.date < s.navDate) series.push({ date: s.navDate, nav: s.nav });
  const first = series[0];
  if (first.date > from) series.unshift(...walk(s.code, from, addDays(first.date, -1), first.nav, growth, swing));
  return { series, real: usable && first.date <= from };
}

// ---------------------------------------------------------------------------
// Which funds the mock investors own
// ---------------------------------------------------------------------------

const BIG = ["HDFC", "ICICI Prudential", "SBI", "Nippon India", "Kotak Mahindra", "Axis", "UTI", "Mirae Asset", "Aditya Birla Sun Life", "DSP", "Tata"];
export type Slot = "large" | "largeMid" | "flexi" | "mid" | "small" | "elss" | "index" | "hybrid" | "debt" | "liquid" | "gold" | "world";

/** One open fund per slot, from well-known fund houses when they have one. A slot may stay empty. */
export function chooseFunds(all: Scheme[]): Partial<Record<Slot, Scheme>> {
  const latest = all.reduce((d, s) => (s.navDate > d ? s.navDate : d), "");
  const fresh = all.filter((s) => s.navDate >= addDays(latest, -7) && !isExchangeTraded(s) && !/segregated|unclaimed|institutional|bonus/i.test(s.name));
  const rank = (s: Scheme) => (BIG.findIndex((b) => s.amc.startsWith(b)) + BIG.length + 1) % (BIG.length + 1);
  const used = new Set<string>();
  const pick = (start: number, fits: (s: Scheme) => boolean) => {
    // Each slot begins at another fund house, so the portfolio is spread over several.
    const n = BIG.length + 1;
    const order = (s: Scheme) => (rank(s) === BIG.length ? n : (rank(s) - start + n) % n);
    const found = fresh.filter((s) => !used.has(s.code) && fits(s)).sort((a, b) => order(a) - order(b) || Number(a.code.replace(/\D/g, "")) - Number(b.code.replace(/\D/g, "")))[0];
    if (found) used.add(found.code);
    return found;
  };
  const group = (g: string) => (s: Scheme) => browseGroup(s) === g;
  const out: Partial<Record<Slot, Scheme>> = {};
  out.large = pick(1, group("Large Cap"));
  // The same fund house as the large cap fund, so money can be switched between the two.
  out.largeMid = pick(1, (s) => group("Large & Mid Cap")(s) && s.amc === out.large?.amc);
  out.flexi = pick(0, group("Flexi Cap"));
  out.mid = pick(4, group("Mid Cap"));
  out.small = pick(3, group("Small Cap"));
  out.elss = pick(5, group("ELSS"));
  out.index = pick(6, (s) => kindOf(s) === "Index" && /nifty 50 index/i.test(s.name));
  out.hybrid = pick(0, (s) => /aggressive hybrid|balanced advantage/i.test(s.subCategory));
  out.debt = pick(2, (s) => /corporate bond|short duration/i.test(s.subCategory));
  out.liquid = pick(2, (s) => /^liquid/i.test(s.subCategory));
  out.gold = pick(3, (s) => assetClass(s) === "Gold" && /gold/i.test(s.name) && !/silver/i.test(s.name));
  out.world = pick(1, (s) => assetClass(s) === "International" && /nasdaq|s&p 500|us /i.test(s.name));
  return out;
}
