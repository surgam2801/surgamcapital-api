// The outside world while the mock data is being made: banks, exchange, KYC agency. It works on the
// simulated date, so units are given out at that day's NAV and orders wait over weekends.
import { createHash } from "node:crypto";
import type { NavPoint } from "../../shared/mf/types";
import { istDate } from "../api/dates";
import { mockProviders } from "../api/providers/mock";
import type { IdentityDetails, PaymentResult, Providers } from "../api/providers/types";
import { getScheme } from "../mf/amfi";

export type World = {
  now: Date;
  prices: Map<string, NavPoint[]>;
  /** Who each Aadhaar number belongs to, and how their KYC ends. */
  people: Map<string, { details: IdentityDetails; review: "APPROVED" | "REJECTED" | "PENDING" }>;
  /** What happens to the next payment made by hand. */
  nextPayment: "FAILED" | "PENDING" | null;
  /** Funds in which the next order is rejected. */
  rejectNext: Set<string>;
  /** SIP payments that the bank declines, by the start of their reference. */
  declinedSips: Set<string>;
  mandatePending: boolean;
};

export const newWorld = (now: Date): World => ({ now, prices: new Map(), people: new Map(), nextPayment: null, rejectNext: new Set(), declinedSips: new Set(), mandatePending: false });

/** The same text always gives the same number of `n` digits. */
const digits = (text: string, n: number) => (BigInt(`0x${createHash("sha256").update(text).digest("hex").slice(0, 15)}`) % 10n ** BigInt(n)).toString().padStart(n, "7");

export function worldProviders(w: World): Omit<Providers, "files"> {
  const base = mockProviders({ now: () => w.now });
  const sentOn = new Map<string, string>();
  const person = (ref: string) => {
    const p = w.people.get(ref.slice("mock-kyc-".length));
    if (!p) throw new Error(`No mock person for ${ref}`);
    return p;
  };
  return {
    ...base,
    sms: { async send() {} },
    kyc: {
      ...base.kyc,
      async startAadhaarOtp({ aadhaarNumber }) {
        return { providerRef: `mock-kyc-${aadhaarNumber}`, otpSentTo: `******${aadhaarNumber.slice(-4)}` };
      },
      async verifyAadhaarOtp(ref) {
        return { ok: true, details: person(ref).details };
      },
      async reviewStatus(ref) {
        const { review } = person(ref);
        return { status: review, reason: review === "REJECTED" ? "The name on your PAN does not match the name on your Aadhaar. Correct one of them and try again." : undefined };
      },
    },
    mandate: {
      async create(input) {
        const providerRef = `mock-mandate-${input.reference}`;
        if (w.mandatePending) return { providerRef, status: "PENDING", authorisationUrl: "https://example.com/mock-mandate" };
        return { providerRef, status: "ACTIVE", umrn: `MOCK${digits(input.reference, 16)}` };
      },
    },
    payment: {
      async collect({ reference }): Promise<PaymentResult> {
        const providerRef = `mock-pay-${reference}`;
        if ([...w.declinedSips].some((s) => reference.startsWith(s))) return { status: "FAILED", providerRef, reason: "Your bank account did not have enough balance." };
        const next = reference.startsWith("SC-ORD") ? w.nextPayment : null;
        if (next) w.nextPayment = null;
        if (next === "FAILED") return { status: "FAILED", providerRef, reason: "Your bank declined the payment." };
        if (next === "PENDING") return { status: "PENDING", providerRef, paymentUrl: "https://example.com/mock-payment" };
        return { status: "SUCCESS", providerRef };
      },
      async status() {
        return null; // no news: the payment stays pending
      },
    },
    exchange: {
      async submit(order) {
        const exchangeRef = `MOCK${digits(order.orderNumber, 10)}`;
        if (w.rejectNext.delete(order.schemeCode)) return { status: "REJECTED", exchangeRef, reason: "The fund house is not accepting new purchases in this scheme right now." };
        sentOn.set(order.orderNumber, istDate(w.now));
        return { status: "ACCEPTED", exchangeRef };
      },
      async status(order) {
        const placed = sentOn.get(order.orderNumber);
        const today = istDate(w.now);
        const price = placed && w.prices.get(order.schemeCode)?.find((p) => p.date >= placed && p.date <= today);
        if (!price) return { status: "PENDING" };
        const amc = (await getScheme(order.schemeCode))?.amc ?? "";
        const units = order.units ?? Math.floor((order.amount! / price.nav) * 10_000) / 10_000;
        return {
          status: "ALLOTTED",
          allotment: {
            folioNumber: order.folioNumber ?? `9${digits(`${order.investorId}:${amc}`, 10)}`,
            units,
            nav: price.nav,
            amount: order.amount ?? Math.round(units * price.nav * 100) / 100,
            tradeDate: price.date,
            sourceRef: order.orderNumber,
          },
        };
      },
    },
  };
}
