// What the API needs from outside companies. Each one still has to be chosen and contracted.
// Until then production uses `unavailable` (every call fails with a clear message) and
// development uses `mock`.

export interface SmsProvider {
  send(mobile: string, text: string): Promise<void>;
}

export type IdentityDetails = { fullName: string; dateOfBirth: string; gender: "MALE" | "FEMALE" | "OTHER"; address: string; source: string };

export interface KycProvider {
  /**
   * Looks for existing KYC at the registration agencies. `identityMatched` must be true only when
   * the record's mobile number is the caller's verified one. Otherwise anybody who knows a PAN
   * could open an account in that person's name.
   */
  lookup(input: { pan: string; mobile: string }): Promise<{ found: boolean; identityMatched: boolean; details?: IdentityDetails }>;
  /** `aadhaarNumber` goes to the provider and nowhere else. */
  startAadhaarOtp(input: { aadhaarNumber: string }): Promise<{ providerRef: string; otpSentTo: string }>;
  resendAadhaarOtp(providerRef: string): Promise<{ otpSentTo: string }>;
  verifyAadhaarOtp(providerRef: string, otp: string): Promise<{ ok: true; details: IdentityDetails } | { ok: false }>;
  matchFace(providerRef: string, photo: Buffer): Promise<{ matched: boolean; score: number }>;
  submit(providerRef: string): Promise<void>;
  reviewStatus(providerRef: string, submittedAt: Date): Promise<{ status: "PENDING" | "APPROVED" | "REJECTED"; reason?: string }>;
}

export interface BankProvider {
  /** Credits ₹1 and compares the account holder's name with the verified KYC name. */
  verifyAccount(input: { accountNumber: string; ifsc: string; holderName: string }): Promise<{ status: "VERIFIED" | "FAILED" | "MISMATCH"; bankName: string; nameMatchScore: number | null }>;
}

export interface MandateProvider {
  /** Mandate types this provider can register. Absent means both. */
  readonly supportedTypes?: ReadonlyArray<"UPI_AUTOPAY" | "E_NACH">;
  create(input: { reference: string; type: "UPI_AUTOPAY" | "E_NACH"; maxAmount: number }): Promise<{ providerRef: string; status: "PENDING" | "ACTIVE"; umrn?: string; authorisationUrl?: string }>;
}

export type PaymentResult = { status: "PENDING" | "SUCCESS" | "FAILED"; providerRef: string; paymentUrl?: string; reason?: string };

export interface PaymentProvider {
  /** Must be safe to repeat: the same `reference` never charges twice. */
  // `orderRefs` are the exchange's own numbers for the orders this payment covers. They are only
  // given when the exchange takes the order first (see `ExchangeProvider.paymentAfterOrder`).
  collect(input: { reference: string; amount: number; method: "UPI" | "NET_BANKING" | "MANDATE"; umrn?: string | null; orderRefs?: string[] }): Promise<PaymentResult>;
  status(reference: string): Promise<PaymentResult | null>;
}

export type Allotment = { folioNumber: string; units: number; nav: number; amount: number; tradeDate: string; sourceRef: string };

export interface ExchangeProvider {
  /**
   * True when the exchange wants the order first and the money after it, against the exchange's
   * own order numbers (BSE StAR MF). False, or absent, when the money is collected first.
   */
  readonly paymentAfterOrder?: boolean;
  /** Where this exchange differs from the defaults in capabilities.ts. */
  readonly capabilities?: import("../capabilities").CapabilityOverrides;
  /** Must be safe to repeat: the same `orderNumber` never places two orders. */
  submit(order: ExchangeOrder): Promise<{ status: "ACCEPTED" | "REJECTED"; exchangeRef: string; reason?: string }>;
  // `authUrl`: the page where the investor confirms the order with the fund house (a one-time code).
  status(order: ExchangeOrder): Promise<{ status: "PENDING"; authUrl?: string } | { status: "REJECTED"; reason: string } | { status: "ALLOTTED"; allotment: Allotment }>;
}

export type ExchangeOrder = { orderNumber: string; schemeCode: string; side: "BUY" | "SELL"; amount: number | null; units: number | null; folioNumber: string | null; investorId: number };

export interface FileStore {
  put(key: string, data: Buffer): Promise<void>;
  remove(key: string): Promise<void>;
}

export type Providers = {
  sms: SmsProvider;
  kyc: KycProvider;
  bank: BankProvider;
  mandate: MandateProvider;
  payment: PaymentProvider;
  exchange: ExchangeProvider;
  files: FileStore;
};
