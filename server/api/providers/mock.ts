// Stand-ins for development and tests. They contact nobody and move no money.
import { randomUUID } from "node:crypto";
import { getScheme } from "../../mf/amfi";
import type { Providers } from "./types";

export const MOCK_AADHAAR_OTP = "123456";
/** This PAN behaves as one whose KYC already exists, as in the app's own mock. */
export const MOCK_EXISTING_KYC_PAN = "ABCDE1234F";

const BANKS: Record<string, string> = { HDFC: "HDFC Bank", ICIC: "ICICI Bank", SBIN: "State Bank of India", UTIB: "Axis Bank", KKBK: "Kotak Mahindra Bank" };

export function mockProviders(opts: { reviewSeconds?: number; now?: () => Date } = {}): Omit<Providers, "files"> {
  const now = opts.now ?? (() => new Date());
  const ref = (kind: string) => `mock-${kind}-${randomUUID()}`;
  return {
    sms: {
      async send(mobile, text) {
        console.log(`[mock sms] to ******${mobile.slice(-4)}: ${text}`);
      },
    },
    kyc: {
      async lookup({ pan }) {
        if (pan !== MOCK_EXISTING_KYC_PAN) return { found: false, identityMatched: false };
        return { found: true, identityMatched: true, details: { fullName: "Sample Investor", dateOfBirth: "1990-01-15", gender: "FEMALE", address: "1 Sample Street, Pune 411001", source: "KRA (sample)" } };
      },
      async startAadhaarOtp() {
        return { providerRef: ref("kyc"), otpSentTo: "******0000" };
      },
      async resendAadhaarOtp() {
        return { otpSentTo: "******0000" };
      },
      async verifyAadhaarOtp(_ref, otp) {
        if (otp !== MOCK_AADHAAR_OTP) return { ok: false };
        return { ok: true, details: { fullName: "Sample Investor", dateOfBirth: "1990-01-15", gender: "FEMALE", address: "1 Sample Street, Pune 411001", source: "Aadhaar e-KYC (sample)" } };
      },
      async matchFace() {
        return { matched: true, score: 98 };
      },
      async submit() {},
      async reviewStatus(_ref, submittedAt) {
        const waited = now().getTime() - submittedAt.getTime();
        return { status: waited >= (opts.reviewSeconds ?? 10) * 1000 ? "APPROVED" : "PENDING" };
      },
    },
    bank: {
      // Account numbers ending 0000 fail and 9999 have another person's name.
      async verifyAccount({ accountNumber, ifsc }) {
        const bankName = BANKS[ifsc.slice(0, 4)] ?? `${ifsc.slice(0, 4)} (sample bank)`;
        if (accountNumber.endsWith("0000")) return { status: "FAILED", bankName, nameMatchScore: null };
        if (accountNumber.endsWith("9999")) return { status: "MISMATCH", bankName, nameMatchScore: 12 };
        return { status: "VERIFIED", bankName, nameMatchScore: 100 };
      },
    },
    mandate: {
      async create() {
        return { providerRef: ref("mandate"), status: "ACTIVE", umrn: ref("umrn").slice(0, 40) };
      },
    },
    payment: {
      async collect({ reference }) {
        return { status: "SUCCESS", providerRef: `mock-pay-${reference}` };
      },
      async status(reference) {
        return { status: "SUCCESS", providerRef: `mock-pay-${reference}` };
      },
    },
    exchange: {
      async submit(order) {
        return { status: "ACCEPTED", exchangeRef: `mock-ex-${order.orderNumber}` };
      },
      async status(order) {
        const scheme = await getScheme(order.schemeCode);
        if (!scheme) return { status: "REJECTED", reason: "The fund is not available." };
        const units = order.units ?? Math.floor(((order.amount ?? 0) / scheme.nav) * 10_000) / 10_000;
        return {
          status: "ALLOTTED",
          allotment: {
            folioNumber: order.folioNumber ?? `MOCK${order.investorId}`,
            units,
            nav: scheme.nav,
            amount: order.amount ?? Math.round(units * scheme.nav * 100) / 100,
            tradeDate: scheme.navDate,
            sourceRef: order.orderNumber,
          },
        };
      },
    },
  };
}
