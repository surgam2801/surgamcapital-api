// Fills an empty mock database. The mock investors live through about three years in a short time:
// a simulated clock moves day by day, they call the same REST API as the app, and the normal
// background jobs run. So every row follows the rules, and has the payload, of real data.
//
// Only what the app has no screen for is written to the tables directly: the advisor's side,
// family links, and switches reported by the registrar.
import { PSYCHOMETRIC_VERSION } from "../api/riskQuestionnaireV2";
import { activateVersion, activeRules, addDraft } from "../api/riskRules";
import { and, eq } from "drizzle-orm";
import {
  familyGroupMembers,
  familyGroups,
  folios,
  goalPlanLines,
  holdings,
  investorProfiles,
  jobLocks,
  kycApplications,
  partnerProfiles,
  payments,
  schemeRecommendations,
  sipInstalments,
  supportConversations,
  supportMessages,
  targetAllocations,
  transactions,
  userCredentials,
  users,
} from "../../drizzle/schema";
import type { ApiConfig } from "../api/config";
import { addDays, addMonths, istDate, istMidnight } from "../api/dates";
import { insertId, type Db } from "../api/db";
import type { Deps } from "../api/deps";
import { schemeRow } from "../api/funds";
import { cleanUp } from "../api/jobs";
import { refreshReviews } from "../api/kyc";
import { createProviders } from "../api/providers";
import { pollOrders, submitQueued } from "../api/settlement";
import { runDueSips } from "../api/sips";
import { allSchemes } from "../mf/amfi";
import { openApi, type Call, type Line } from "./client";
import { backdate, clearAll, MOCK_OTP } from "./database";
import { chooseFunds, fillMarket, pricesSince, type Slot } from "./market";
import { newWorld, worldProviders } from "./world";

export const LOGINS: [username: string, what: string][] = [
  ["priya.nair", "everything: holdings, SIPs, goals, family, orders in every state"],
  ["rohan.nair", "Priya's husband, with a smaller portfolio of his own"],
  ["anita.nair", "KYC done, nothing set up yet"],
  ["new.investor", "just signed up, KYC not started"],
  ["kyc.review", "KYC under review"],
  ["kyc.rejected", "KYC rejected, can try again"],
];

const MARKER = "mock-data:v1";
const MONTHS = 39;
const HOUR = 3_600_000;

/** When this database was filled. Null when it was not, or not completely. */
export async function seededAt(db: Db): Promise<Date | null> {
  const [row] = await db.select().from(jobLocks).where(eq(jobLocks.name, MARKER));
  return row?.lockedUntil ?? null;
}

/** Fills the database unless that was done before. A half-finished run is cleared and repeated. */
export async function seed(config: ApiConfig, db: Db, opts: { now?: Date; log?: (line: string) => void } = {}): Promise<boolean> {
  if (await seededAt(db)) return false;
  await clearAll(db);
  await run(config, db, opts.now ?? new Date(), opts.log ?? (() => {}));
  return true;
}

async function run(config: ApiConfig, db: Db, realNow: Date, log: (line: string) => void): Promise<void> {
  const since = new Date(Date.now() - 2000);
  const end = new Date(realNow.getTime() - 60_000);
  const today = istDate(end);
  const start = addMonths(today, -MONTHS);
  const world = newWorld(istMidnight(start));
  const deps: Deps = { config: { ...config, fixedOtp: MOCK_OTP }, db, now: () => world.now, providers: { ...createProviders(config), ...worldProviders(world) } };
  const stamp = () => backdate(db, since, world.now);

  // The behaviour-based risk questionnaire (version 2), in use from the start.
  await activeRules(db);
  await activateVersion(db, await addDraft(db, PSYCHOMETRIC_VERSION), "Mock data", world.now);

  // --- Funds ------------------------------------------------------------------
  const all = await allSchemes();
  const funds = chooseFunds(all);
  const chosen = Object.values(funds).filter((s) => s !== undefined); // a short list leaves slots empty
  log(`making details for ${all.length} funds and reading the price history of ${chosen.length}`);
  await fillMarket(db, all, new Set(chosen.map((s) => s.code)), today);
  const madeUp: string[] = [];
  await Promise.all(
    chosen.map(async (s) => {
      const { series, real } = await pricesSince(s, start);
      world.prices.set(s.code, series);
      if (!real) madeUp.push(s.name);
    }),
  );
  if (madeUp.length) log(`past prices are partly made up, because the full history was not available: ${madeUp.join(", ")}`);
  const rowId = async (slot: Slot) => (await schemeRow(db, funds[slot]!.code)).id;

  // --- What happens when ------------------------------------------------------
  const api = await openApi(deps, funds);
  const { buy, redeem, sipOf, register, doKyc } = api;
  const plan = new Map<string, (() => Promise<unknown>)[]>();
  const on = (day: string, work: () => Promise<unknown>) => void plan.set(day, [...(plan.get(day) ?? []), work]);
  const as = (username: string, day: string, work: (call: Call) => Promise<unknown>) => on(day, async () => work(await api.signIn(username)));
  const priya = (day: string, work: (call: Call) => Promise<unknown>) => as("priya.nair", day, work);
  const rohan = (day: string, work: (call: Call) => Promise<unknown>) => as("rohan.nair", day, work);
  /** A day in the month that many months ago. */
  const ago = (months: number, day: number) => addMonths(`${today.slice(0, 7)}-01`, -months).slice(0, 8) + String(day).padStart(2, "0");
  const year = (n: number) => Number(today.slice(0, 4)) + n;
  const ids = async (username: string) => {
    const [row] = await db
      .select({ userId: users.id, investorId: investorProfiles.id })
      .from(userCredentials)
      .innerJoin(users, eq(users.id, userCredentials.userId))
      .innerJoin(investorProfiles, eq(investorProfiles.userId, users.id))
      .where(eq(userCredentials.username, username));
    return row;
  };

  // Aadhaar numbers never start with 9999 in real life: UIDAI keeps that range for tests.
  const person = (aadhaar: string, fullName: string, dateOfBirth: string, gender: "MALE" | "FEMALE", address: string, review: "APPROVED" | "REJECTED" | "PENDING" = "APPROVED") =>
    world.people.set(aadhaar, { details: { fullName, dateOfBirth, gender, address, source: "Aadhaar e-KYC (sample)" }, review });
  person("999900000018", "Priya Nair", "1988-04-12", "FEMALE", "Flat 704, Sample Heights, Baner, Pune 411045");
  person("999900000026", "Rohan Nair", "1985-11-02", "MALE", "Flat 704, Sample Heights, Baner, Pune 411045");
  person("999900000034", "Anita Nair", "1957-08-25", "FEMALE", "12 Sample Street, Thrissur 680001");
  person("999900000042", "Karan Mehta", "1993-01-30", "MALE", "44 Sample Road, Navrangpura, Ahmedabad 380009", "PENDING");
  person("999900000059", "Neha Agarwal", "1990-09-05", "FEMALE", "21 Sample Nagar, Lucknow 226010", "REJECTED");

  let advisorId = 0;
  let partnerId = 0;
  const giveAdvisor = async (username: string) => db.update(investorProfiles).set({ partnerId }).where(eq(investorProfiles.id, (await ids(username)).investorId));
  on(start, async () => {
    const phone = "+915555550100"; // not a number anybody can have
    advisorId = insertId(await db.insert(users).values({ mobile: phone, email: "rahul.kumar@example.com", name: "Rahul Kumar", role: "PARTNER_MFD" }).returning({ id: users.id }));
    partnerId = insertId(
      await db.insert(partnerProfiles).values({
        userId: advisorId,
        partnerCode: "MOCK_PUNE_001",
        businessName: "Kumar Wealth (sample)",
        arn: "ARN-000001",
        arnExpiryDate: istMidnight(addMonths(today, 20)),
        euin: "E000001",
        nismNumber: "MOCK-NISM-001",
        nismExpiryDate: istMidnight(addMonths(today, 14)),
        phone,
        complianceStatus: "APPROVED",
        complianceApprovedAt: world.now,
      }).returning({ id: partnerProfiles.id }),
    );
  });

  // Priya -----------------------------------------------------------------------
  on(addDays(start, 1), async () => doKyc(await register("priya.nair", "9000000001"), "ZZZPN0001Z", "999900000018"));
  priya(addDays(start, 3), async (call) => {
    const bank = await call("POST", "/investors/me/bank-accounts", { accountNumber: "50100000001234", ifsc: "HDFC0000001" });
    await call("POST", "/investors/me/mandates", { bankAccountId: bank.id, type: "UPI_AUTOPAY", maxAmount: 50_000 });
    await call("PUT", "/investors/me/nominees", { nominees: [{ fullName: "Rohan Nair", relationship: "Husband", dateOfBirth: "1985-11-02", sharePct: 100 }] });
    await giveAdvisor("priya.nair");
  });
  // Recent, because a risk profile lasts 12 months.
  priya(ago(4, 12), async (call) =>
    call("POST", "/investors/me/risk-profile", {
      version: (await call("GET", "/investors/me/risk-profile/questions")).version,
      answers: {
        ...{ age: 3, incomeStability: 3, dependants: 3, emergencyFund: 3, emiShare: 3, netWorthShare: 3 },
        ...{ selfView: 3, sureOrChance: 3, coinToss: 3, yearRange: 3, regret: 2, objective: 3 },
        ...{ sellPoint: 3, checkFrequency: 3, pastFall: 4, sipPause: 4, experience: 4 }, // held on in 2020: composure passed
      },
    }),
  );
  priya(addDays(start, 10), (call) => buy(call, "LUMPSUM", [["elss", 50_000]])); // old enough to redeem now

  const goals: Record<string, string> = {};
  priya(ago(36, 2), async (call) => {
    const add = async (key: string, goal: Record<string, unknown>) => void (goals[key] = (await call("POST", "/goals", goal)).id);
    await add("education", { name: "Aarav's education", goalType: "EDUCATION", targetYear: year(12), targetAmount: 4_000_000, inflationPct: 8 });
    await add("retirement", { name: "Retirement", goalType: "RETIREMENT", targetYear: year(24), targetAmount: 30_000_000 });
    await add("emergency", { name: "Emergency fund", goalType: "EMERGENCY", targetYear: year(1), targetAmount: 300_000, returnPct: 6 });
    // The advisor's plan for each goal, and the mix agreed for the whole portfolio.
    const choose = async (key: string, shares: Line[]) => {
      const there = shares.filter(([slot]) => funds[slot]);
      const sum = there.reduce((n, [, share]) => n + share, 0);
      let left = 100;
      for (const [i, [slot, share]] of there.entries()) {
        const pct = i === there.length - 1 ? left : Math.round((share / sum) * 100);
        left -= pct;
        await db.insert(goalPlanLines).values({ goalId: Number(goals[key]), schemeId: await rowId(slot), sharePct: pct.toFixed(2), setByUserId: advisorId });
      }
    };
    await choose("education", [["large", 50], ["largeMid", 30], ["gold", 20]]);
    await choose("retirement", [["index", 40], ["flexi", 30], ["mid", 20], ["small", 10]]);
    await choose("emergency", [["liquid", 100]]);
    const { investorId } = await ids("priya.nair");
    const mix = { Equity: 60, Debt: 25, Gold: 10, International: 5 };
    await db.insert(targetAllocations).values(Object.entries(mix).map(([assetClass, pct]) => ({ investorId, assetClass, targetPct: pct.toFixed(2), setByUserId: advisorId })));
  });
  priya(ago(36, 3), (call) => buy(call, "SIP", [["large", 5000], ["largeMid", 3000]], { sipDay: 5, annualStepUpPercent: 10, goalId: goals.education }));
  priya(ago(34, 8), (call) => buy(call, "SIP", [["index", 4000], ["flexi", 3000]], { sipDay: 15, goalId: goals.retirement }));
  priya(ago(30, 11), (call) => buy(call, "LUMPSUM", [["liquid", 150_000]], { goalId: goals.emergency }));
  priya(ago(28, 6), async (call) => {
    await call("POST", "/investors/me/bank-accounts", { accountNumber: "000401555678", ifsc: "ICIC0000004" });
    await call("POST", "/investors/me/bank-accounts", { accountNumber: "30200009999", ifsc: "SBIN0000001" }); // in another person's name
  });
  priya(ago(26, 17), (call) => buy(call, "LUMPSUM", [["gold", 60_000], ["debt", 75_000]]));
  priya(ago(24, 19), async (call) => {
    world.nextPayment = "FAILED";
    await buy(call, "LUMPSUM", [["mid", 25_000], ["large", 25_000]]);
    await buy(call, "LUMPSUM", [["mid", 25_000], ["large", 25_000]]);
  });
  priya(ago(22, 4), (call) => buy(call, "SIP", [["small", 2000], ["gold", 1000]], { sipDay: 20 }));
  priya(ago(18, 10), (call) => {
    if (funds.gold) world.rejectNext.add(funds.gold.code);
    return buy(call, "LUMPSUM", [["hybrid", 40_000], ["liquid", 10_000], ["gold", 10_000]]); // two go through, one does not
  });
  priya(ago(17, 9), (call) => buy(call, "LUMPSUM", [["world", 30_000]]));
  priya(ago(14, 6), (call) => redeem(call, "liquid", 30_000));
  on(ago(13, 24), switchFunds);
  priya(ago(10, 12), (call) => redeem(call, "large", 25_000));
  priya(ago(9, 7), async (call) => {
    const sip = (await sipOf(call, "small")) ?? (await sipOf(call, "gold"));
    if (sip) await call("POST", `/sips/${sip.id}/stop`, { reason: "I want to invest in another fund" });
  });
  priya(ago(8, 1), async (call) => {
    const sip = await sipOf(call, "index");
    if (sip) world.declinedSips.add(`SC-SIP-${sip.id}-${sip.nextInstalment.replace(/-/g, "")}`);
  });
  priya(ago(7, 11), (call) => {
    if (funds.hybrid ?? funds.liquid) world.rejectNext.add((funds.hybrid ?? funds.liquid)!.code);
    return buy(call, "LUMPSUM", [[funds.hybrid ? "hybrid" : "liquid", 20_000]]); // rejected as a whole
  });
  priya(ago(6, 14), (call) =>
    call("PUT", "/investors/me/nominees", {
      nominees: [
        { fullName: "Rohan Nair", relationship: "Husband", dateOfBirth: "1985-11-02", sharePct: 60 },
        { fullName: "Aarav Nair", relationship: "Son", dateOfBirth: `${year(-9)}-06-18`, sharePct: 40, guardianName: "Rohan Nair" },
      ],
    }),
  );
  priya(ago(5, 9), (call) => redeem(call, "gold", 8000));
  priya(ago(4, 13), (call) => call("POST", "/goals", { name: "Europe holiday", goalType: "TRAVEL", targetYear: year(3), targetAmount: 600_000, returnPct: 9 }));
  priya(addDays(today, -40), async (call) => {
    const { items } = await call("GET", "/investors/me/bank-accounts");
    const bank = items.filter((b: any) => b.verificationStatus === "VERIFIED").at(-1);
    world.mandatePending = true;
    await call("POST", "/investors/me/mandates", { bankAccountId: bank.id, type: "ENACH", maxAmount: 100_000 });
    world.mandatePending = false;
  });
  priya(addDays(today, -25), async (call) => {
    for (const slot of ["mid", "world", "elss", "index", "large"] as const) if (funds[slot]) await call("POST", `/investors/me/watchlist/${funds[slot]!.code}`);
    await call("POST", "/support/callbacks", { topic: "Portfolio review", slot: "tomorrow, 4-6 PM" });
  });
  priya(addDays(today, -12), async (call) => {
    const { userId, investorId } = await ids("priya.nair");
    const say = async (minutes: number, sender: "INVESTOR" | "ADVISOR", text: string) => {
      await stamp();
      world.now = new Date(world.now.getTime() + minutes * 60_000);
      if (sender === "INVESTOR") return void (await call("POST", "/support/advisor-chat", { message: text }));
      const [c] = await db.select({ id: supportConversations.id }).from(supportConversations).where(eq(supportConversations.userId, userId));
      await db.insert(supportMessages).values({ conversationId: c.id, senderType: "ADVISOR", senderUserId: advisorId, body: text });
      await db.update(supportConversations).set({ lastMessageAt: world.now }).where(eq(supportConversations.id, c.id));
    };
    await say(0, "INVESTOR", "Hi Rahul, one of my SIP payments failed some months ago. Do I need to do anything?");
    await say(4, "ADVISOR", "Hello Priya. No, the SIP carried on the next month. Only that one instalment was missed.");
    await say(2, "INVESTOR", "Thank you. Can we also go over my goals this month?");
    await say(3, "ADVISOR", "Of course. I have set your next review date. You can see it on your profile.");
    await db.update(investorProfiles).set({ nextReviewOn: addDays(today, 16) }).where(eq(investorProfiles.id, investorId));
  });
  priya(addDays(today, -10), async (call) => {
    const sip = (await sipOf(call, "flexi")) ?? (await sipOf(call, "largeMid"));
    if (sip) await call("POST", `/sips/${sip.id}/pause`, { instalments: 2 });
  });

  // A switch is reported by the registrar, not ordered here. The next SIP instalment in each fund
  // brings it into the holding.
  async function switchFunds() {
    if (!funds.large || !funds.largeMid) return;
    const { investorId } = await ids("priya.nair");
    const amount = 20_000;
    for (const [slot, type] of [["large", "SWITCH_OUT"], ["largeMid", "SWITCH_IN"]] as const) {
      const schemeId = await rowId(slot);
      const [held] = await db.select({ folioId: holdings.folioId }).from(holdings).where(and(eq(holdings.investorId, investorId), eq(holdings.schemeId, schemeId)));
      const { date, nav } = world.prices.get(funds[slot]!.code)!.filter((p) => p.date <= istDate(world.now)).at(-1)!;
      const units = Math.floor((amount / nav) * 10_000) / 10_000;
      await db.insert(transactions).values({ investorId, folioId: held.folioId, schemeId, type, tradeDate: date, amount: amount.toFixed(2), units: units.toFixed(4), nav: nav.toFixed(4), source: "REGISTRAR", sourceRef: `MOCK-${type}-1` });
    }
  }

  // Rohan -----------------------------------------------------------------------
  on(ago(30, 18), async () => doKyc(await register("rohan.nair", "9000000002"), "ZZZPN0002Z", "999900000026"));
  rohan(ago(30, 21), async (call) => {
    const bank = await call("POST", "/investors/me/bank-accounts", { accountNumber: "39900004321", ifsc: "SBIN0000001" });
    await call("POST", "/investors/me/mandates", { bankAccountId: bank.id, type: "UPI_AUTOPAY", maxAmount: 25_000 });
    await call("PUT", "/investors/me/nominees", { nominees: [{ fullName: "Priya Nair", relationship: "Wife", dateOfBirth: "1988-04-12", sharePct: 100 }] });
    await giveAdvisor("rohan.nair");
  });
  rohan(ago(29, 5), (call) => buy(call, "SIP", [["large", 4000], ["elss", 2500]], { sipDay: 10 })); // ELSS still locked in
  rohan(ago(25, 16), (call) => buy(call, "LUMPSUM", [["liquid", 80_000], ["mid", 40_000]]));

  // Anita and the family group ---------------------------------------------------
  on(ago(3, 8), async () => doKyc(await register("anita.nair", "9000000003"), "ZZZPN0003Z", "999900000034"));
  on(ago(3, 9), async () => {
    const people = [
      { investorId: (await ids("priya.nair")).investorId, displayName: "Priya Nair", relationship: "Wife", accessStatus: "GRANTED" as const },
      { investorId: (await ids("rohan.nair")).investorId, displayName: "Rohan Nair", relationship: "Husband", accessStatus: "GRANTED" as const },
      { investorId: (await ids("anita.nair")).investorId, displayName: "Anita Nair", relationship: "Mother", accessStatus: "INVITED" as const },
    ];
    const familyGroupId = insertId(await db.insert(familyGroups).values({ primaryInvestorId: people[0].investorId, groupName: "Nair family" }).returning({ id: familyGroups.id }));
    await db.insert(familyGroupMembers).values(people.map((p) => ({ familyGroupId, ...p })));
    for (const p of people) await db.update(investorProfiles).set({ familyGroupId }).where(eq(investorProfiles.id, p.investorId));
  });

  // People who are still on their way in -----------------------------------------
  on(addDays(today, -5), () => register("new.investor", "9000000004"));
  on(addDays(today, -4), async () => doKyc(await register("kyc.rejected", "9000000006"), "ZZZPN0005Z", "999900000059"));
  on(addDays(today, -2), async () => doKyc(await register("kyc.review", "9000000005"), "ZZZPN0004Z", "999900000042"));

  on(addDays(today, -30), async () => {
    const notes: [slot: Slot, isCorePick: boolean, note: string][] = [
      ["large", true, "A steady core for goals more than 7 years away."],
      ["flexi", true, "Can move between large, mid and small companies."],
      ["index", true, "A low-cost way to own the 50 largest companies."],
      ["mid", false, "For money that can stay invested for 10 years."],
      ["hybrid", false, "Aims for smaller swings than a pure equity fund."],
      ["liquid", false, "A place for an emergency fund."],
    ];
    for (const [i, [slot, isCorePick, note]] of notes.entries()) {
      if (funds[slot]) await db.insert(schemeRecommendations).values({ schemeId: await rowId(slot), note: `Sample note: ${note}`, isCorePick, sortOrder: i + 1 });
    }
  });

  // --- Live through it ----------------------------------------------------------
  const clock = (day: string, hour: number) => void (world.now = new Date(istMidnight(day).getTime() + hour * HOUR));
  const jobTables = [sipInstalments, payments, transactions, folios, holdings];
  try {
    log(`investing from ${start} to ${today}`);
    for (let day = start; day < today; day = addDays(day, 1)) {
      clock(day, 10);
      await runDueSips(deps);
      await submitQueued(deps);
      const work = plan.get(day) ?? [];
      for (const step of work) {
        clock(day, 11.25);
        await step();
        await stamp();
      }
      clock(day, 22);
      await pollOrders(deps);
      await refreshReviews(deps);
      await backdate(db, since, world.now, work.length ? undefined : jobTables);
    }

    // Today's orders are still on their way.
    world.now = new Date(Math.max(istMidnight(today).getTime(), end.getTime() - 20 * 60_000));
    await runDueSips(deps);
    let call = await api.signIn("priya.nair");
    await buy(call, "LUMPSUM", [["large", 15_000]], { goalId: goals.education });
    await redeem(call, "liquid", 5000);
    await stamp();
    world.now = end;
    call = await api.signIn("priya.nair"); // the first sign-in lasts 15 minutes
    world.nextPayment = "PENDING";
    await buy(call, "LUMPSUM", [["index", 10_000]]);

    // Without the agency's reference nobody asks how the review went, so it stays under review.
    await db.update(kycApplications).set({ providerRef: null }).where(eq(kycApplications.status, "UNDER_REVIEW"));
    await cleanUp(deps);
    await stamp();
    await db.insert(jobLocks).values({ name: MARKER, lockedUntil: realNow });
  } finally {
    await api.close();
  }
}
