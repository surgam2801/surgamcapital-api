import {
  boolean,
  date,
  decimal,
  index,
  int,
  json,
  mediumtext,
  mysqlEnum,
  mysqlTable,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";
import { relations } from "drizzle-orm";

// ============================================================================
// 1. IDENTITY, USERS & ROLES (FND-01, FND-02, FND-03)
// ============================================================================

export const users = mysqlTable("users", {
  id: int("id").autoincrement().primaryKey(),
  openId: varchar("open_id", { length: 64 }).unique(),
  mobile: varchar("mobile", { length: 15 }).notNull().unique(),
  email: varchar("email", { length: 320 }).unique(),
  name: varchar("name", { length: 255 }),
  role: mysqlEnum("role", [
    "INVESTOR",
    "PARTNER_MFD",
    "PARTNER_STAFF",
    "SURGAM_RM",
    "OPS_EXECUTIVE",
    "COMPLIANCE_OFFICER",
    "PRINCIPAL_OFFICER",
    "FINANCE_CONTROLLER",
    "PLATFORM_ADMIN",
  ]).default("INVESTOR").notNull(),
  status: mysqlEnum("status", ["ACTIVE", "SUSPENDED", "BLOCKED"]).default("ACTIVE").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
  lastSignedIn: timestamp("last_signed_in"),
  language: mysqlEnum("language", ["en", "hi", "mr"]).default("en").notNull(),
  theme: mysqlEnum("theme", ["light", "dark", "rose"]).default("light").notNull(),
});

export const familyGroups = mysqlTable("family_groups", {
  id: int("id").autoincrement().primaryKey(),
  primaryInvestorId: int("primary_investor_id").notNull(),
  groupName: varchar("group_name", { length: 100 }).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const partnerProfiles = mysqlTable("partner_profiles", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("user_id").notNull().unique(),
  partnerCode: varchar("partner_code", { length: 32 }).notNull().unique(), // e.g., PTR_MUM_042
  businessName: varchar("business_name", { length: 255 }).notNull(),
  arn: varchar("arn", { length: 32 }).notNull().unique(),
  arnExpiryDate: timestamp("arn_expiry_date").notNull(),
  euin: varchar("euin", { length: 32 }).notNull(),
  nismNumber: varchar("nism_number", { length: 64 }).notNull(),
  nismExpiryDate: timestamp("nism_expiry_date").notNull(),
  phone: varchar("phone", { length: 15 }), // shown to clients as the advisor's contact number
  modelType: mysqlEnum("model_type", ["MODEL_A", "MODEL_B"]).default("MODEL_A").notNull(), // A: Revenue Share, B: Platform Fee
  revenueSharePct: decimal("revenue_share_pct", { precision: 5, scale: 2 }).default("80.00"),
  platformFeeMonthly: decimal("platform_fee_monthly", { precision: 10, scale: 2 }).default("0.00"),
  foundingPartner: boolean("founding_partner").default(false).notNull(),
  complianceStatus: mysqlEnum("compliance_status", ["PENDING", "APPROVED", "SUSPENDED", "TERMINATED"]).default("PENDING").notNull(),
  complianceApprovedAt: timestamp("compliance_approved_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const investorProfiles = mysqlTable("investor_profiles", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("user_id").notNull().unique(),
  familyGroupId: int("family_group_id"),
  channelTag: varchar("channel_tag", { length: 64 }).default("SURGAM_DIRECT").notNull(), // "SURGAM_DIRECT" or partnerCode
  partnerId: int("partner_id"), // Foreign key to partner_profiles.id if partner client
  // PAN is empty until KYC completes. panHash is a keyed hash, so one PAN cannot open two accounts.
  panNumberEncrypted: varchar("pan_number_encrypted", { length: 255 }),
  panNumberMasked: varchar("pan_number_masked", { length: 16 }), // e.g. "******234F"
  panHash: varchar("pan_hash", { length: 64 }).unique(),
  kraStatus: mysqlEnum("kra_status", ["VALIDATED", "REGISTERED", "ON_HOLD", "REJECTED", "NOT_CHECKED"]).default("NOT_CHECKED").notNull(),
  // DATE, not TIMESTAMP: MySQL timestamps cannot hold dates before 1970.
  dateOfBirth: date("date_of_birth", { mode: "string" }),
  gender: mysqlEnum("gender", ["MALE", "FEMALE", "OTHER"]),
  taxStatus: mysqlEnum("tax_status", ["RESIDENT_INDIVIDUAL", "NRI", "HUF", "MINOR"]).default("RESIDENT_INDIVIDUAL").notNull(),
  pepFlag: boolean("pep_flag").default(false).notNull(), // Politically Exposed Person
  vulnerableFlag: boolean("vulnerable_flag").default(false).notNull(), // Age > 60 or declared distress
  nextReviewOn: date("next_review_on", { mode: "string" }),
  nomineeOptOutAt: timestamp("nominee_opt_out_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// What an exchange needs to know about the investor beyond KYC (occupation, income, address, FATCA answers).
// Values are our own neutral codes; the exchange layer translates them. One row per investor.
export const investorExchangeProfiles = mysqlTable("investor_exchange_profiles", {
  id: int("id").autoincrement().primaryKey(),
  investorId: int("investor_id").notNull().unique(),
  occupation: mysqlEnum("occupation", ["BUSINESS", "SERVICE", "PROFESSIONAL", "AGRICULTURE", "RETIRED", "HOUSEWIFE", "STUDENT", "OTHER"]).notNull(),
  incomeSlab: mysqlEnum("income_slab", ["BELOW_1_LAKH", "1_TO_5_LAKH", "5_TO_10_LAKH", "10_TO_25_LAKH", "25_LAKH_TO_1_CRORE", "ABOVE_1_CRORE"]).notNull(),
  sourceOfWealth: mysqlEnum("source_of_wealth", ["SALARY", "BUSINESS_INCOME", "GIFT", "ANCESTRAL_PROPERTY", "RENTAL_INCOME", "PRIZE_MONEY", "ROYALTY", "OTHER"]).notNull(),
  pepStatus: mysqlEnum("pep_status", ["NO", "YES", "RELATIVE"]).default("NO").notNull(),
  birthPlace: varchar("birth_place", { length: 40 }).notNull(),
  birthCountry: varchar("birth_country", { length: 2 }).default("IN").notNull(), // ISO code
  taxResidencyCountry: varchar("tax_residency_country", { length: 2 }).default("IN").notNull(),
  addressLine1: varchar("address_line_1", { length: 40 }).notNull(),
  addressLine2: varchar("address_line_2", { length: 40 }),
  addressLine3: varchar("address_line_3", { length: 40 }),
  city: varchar("city", { length: 35 }).notNull(),
  stateCode: varchar("state_code", { length: 2 }).notNull(), // exchange state codes, e.g. MA
  pincode: varchar("pincode", { length: 6 }).notNull(),
  country: varchar("country", { length: 2 }).default("IN").notNull(),
  ckycNumber: varchar("ckyc_number", { length: 14 }),
  fatcaConfirmedAt: timestamp("fatca_confirmed_at").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
});

// Every call to the exchange: written before it is sent and completed when the reply (or the silence) is known.
// Requests and replies are encrypted, and passwords and session tokens are removed before they get here.
export const bseRequests = mysqlTable("bse_requests", {
  id: int("id").autoincrement().primaryKey(),
  correlationId: varchar("correlation_id", { length: 40 }).notNull().unique(),
  service: varchar("service", { length: 32 }).notNull(),
  operation: varchar("operation", { length: 64 }).notNull(),
  reference: varchar("reference", { length: 64 }), // our order number, client code and so on
  url: varchar("url", { length: 255 }).notNull(),
  // SENT until the reply is known. UNKNOWN means we do not know whether BSE acted: look before sending again.
  status: mysqlEnum("status", ["SENT", "OK", "FAILED", "UNKNOWN"]).default("SENT").notNull(),
  httpStatus: int("http_status"),
  requestEncrypted: text("request_encrypted").notNull(),
  responseEncrypted: text("response_encrypted"),
  error: varchar("error", { length: 255 }),
  durationMs: int("duration_ms"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  completedAt: timestamp("completed_at"),
}, (t) => [index("bse_requests_reference_idx").on(t.reference), index("bse_requests_status_idx").on(t.status)]);

// ============================================================================
// 2. COMPLIANCE, VERIFICATION & DPDP (ONB-04, ONB-08, FND-06, CMP-01)
// ============================================================================

export const bankAccounts = mysqlTable("bank_accounts", {
  id: int("id").autoincrement().primaryKey(),
  investorId: int("investor_id").notNull(),
  accountNumberEncrypted: varchar("account_number_encrypted", { length: 255 }).notNull(),
  accountNumberMasked: varchar("account_number_masked", { length: 32 }).notNull(),
  accountHash: varchar("account_hash", { length: 64 }), // keyed hash of IFSC + number, blocks duplicates
  ifscCode: varchar("ifsc_code", { length: 16 }).notNull(),
  bankName: varchar("bank_name", { length: 128 }).notNull(),
  accountType: mysqlEnum("account_type", ["SAVINGS", "CURRENT", "NRE", "NRO"]).default("SAVINGS").notNull(),
  pennyDropStatus: mysqlEnum("penny_drop_status", ["PENDING", "VERIFIED", "FAILED", "MISMATCH"]).default("PENDING").notNull(),
  pennyDropNameMatchScore: decimal("penny_drop_name_match_score", { precision: 5, scale: 2 }),
  isPrimary: boolean("is_primary").default(true).notNull(),
  // When this account was registered with the exchange. Empty until then.
  exchangeSyncedAt: timestamp("exchange_synced_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [uniqueIndex("bank_accounts_investor_hash_uq").on(t.investorId, t.accountHash)]);

export const nominees = mysqlTable("nominees", {
  id: int("id").autoincrement().primaryKey(),
  investorId: int("investor_id").notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  relationship: varchar("relationship", { length: 64 }).notNull(),
  dateOfBirth: date("date_of_birth", { mode: "string" }).notNull(),
  allocationPct: decimal("allocation_pct", { precision: 5, scale: 2 }).notNull(),
  isMinor: boolean("is_minor").default(false).notNull(),
  guardianName: varchar("guardian_name", { length: 255 }),
  guardianPanMasked: varchar("guardian_pan_masked", { length: 16 }),
  // The nominee's own PAN is optional. Kept encrypted; only the masked form is ever shown.
  panEncrypted: varchar("pan_encrypted", { length: 255 }),
  panMasked: varchar("pan_masked", { length: 16 }),
  optOutSigned: boolean("opt_out_signed").default(false).notNull(),
  removedAt: timestamp("removed_at"), // replaced nominees are kept for the record
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [index("nominees_investor_idx").on(t.investorId)]);

export const riskProfiles = mysqlTable("risk_profiles", {
  id: int("id").autoincrement().primaryKey(),
  investorId: int("investor_id").notNull(),
  capacityScore: int("capacity_score").notNull(), // the CAPACITY section total: the loss the finances can bear
  toleranceScore: int("tolerance_score").notNull(), // the TOLERANCE section total: the loss the investor can stomach
  score: int("score").notNull(), // the lower of the two; decides the tier
  tier: mysqlEnum("tier", ["CONSERVATIVE", "MODERATE", "MODERATELY_AGGRESSIVE", "AGGRESSIVE"]).notNull(),
  responsesJson: json("responses_json").notNull(), // question code -> number of the chosen answer, from 1
  version: int("version").default(1).notNull(), // of the questionnaire; its rules explain this profile
  expiresAt: timestamp("expires_at").notNull(), // 12-month expiry (ONB-08)
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [index("risk_profiles_investor_idx").on(t.investorId)]); // every retake is kept; the newest counts

// The risk questionnaire and its rules, kept as data so the advisory team can change them without a
// release. Each change is a new version: copy the active one, edit the draft, check it, activate it.
// A version that has been active is never edited, because saved profiles are explained by it.
// npm run risk -- help
export const riskQuestionnaires = mysqlTable("risk_questionnaires", {
  id: int("id").autoincrement().primaryKey(),
  version: int("version").notNull(),
  status: mysqlEnum("status", ["DRAFT", "ACTIVE", "RETIRED"]).default("DRAFT").notNull(),
  validMonths: int("valid_months").notNull(), // how long a profile lasts before it must be retaken
  note: varchar("note", { length: 255 }), // what changed in this version
  approvedBy: varchar("approved_by", { length: 255 }),
  activatedAt: timestamp("activated_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [uniqueIndex("risk_questionnaires_version_idx").on(t.version)]);

export const riskQuestions = mysqlTable("risk_questions", {
  id: int("id").autoincrement().primaryKey(),
  version: int("version").notNull(),
  code: varchar("code", { length: 32 }).notNull(), // the API's name for it, such as age
  // CAPACITY: the loss the finances can bear. TOLERANCE: the loss the investor can stomach.
  section: mysqlEnum("section", ["CAPACITY", "TOLERANCE"]).notNull(),
  position: int("position").notNull(), // order within the section
  textEn: varchar("text_en", { length: 500 }).notNull(),
  textHi: varchar("text_hi", { length: 500 }), // English is shown when a translation is missing
  textMr: varchar("text_mr", { length: 500 }),
}, (t) => [uniqueIndex("risk_questions_code_idx").on(t.version, t.code)]);

export const riskAnswerOptions = mysqlTable("risk_answer_options", {
  id: int("id").autoincrement().primaryKey(),
  questionId: int("question_id").notNull(),
  number: int("number").notNull(), // 1, 2, 3... in the order shown; the app sends this back
  points: int("points").notNull(), // higher means the investor can take more risk
  textEn: varchar("text_en", { length: 255 }).notNull(),
  textHi: varchar("text_hi", { length: 255 }),
  textMr: varchar("text_mr", { length: 255 }),
}, (t) => [uniqueIndex("risk_answer_options_number_idx").on(t.questionId, t.number)]);

/** Which tier a section total falls in. The bands must cover every possible total, without overlap. */
export const riskTierBands = mysqlTable("risk_tier_bands", {
  id: int("id").autoincrement().primaryKey(),
  version: int("version").notNull(),
  tier: mysqlEnum("tier", ["CONSERVATIVE", "MODERATE", "MODERATELY_AGGRESSIVE", "AGGRESSIVE"]).notNull(),
  minScore: int("min_score").notNull(),
  maxScore: int("max_score").notNull(), // inclusive
}, (t) => [uniqueIndex("risk_tier_bands_tier_idx").on(t.version, t.tier)]);

/** The model portfolio for a tier and the years left to a goal. Each tier's rows run from 0 years with no gap, the last open-ended. */
export const riskModelPortfolios = mysqlTable("risk_model_portfolios", {
  id: int("id").autoincrement().primaryKey(),
  version: int("version").notNull(),
  tier: mysqlEnum("tier", ["CONSERVATIVE", "MODERATE", "MODERATELY_AGGRESSIVE", "AGGRESSIVE"]).notNull(),
  fromYears: int("from_years").notNull(),
  toYears: int("to_years"), // exclusive; null for no upper limit
  portfolio: mysqlEnum("portfolio", ["SHORT_TERM_GOAL", "RETIREE", "GROWTH_LITE", "GROWTH"]).notNull(),
}, (t) => [uniqueIndex("risk_model_portfolios_band_idx").on(t.version, t.tier, t.fromYears)]);

export const dpdpConsentStore = mysqlTable("dpdp_consent_store", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("user_id").notNull(),
  purpose: varchar("purpose", { length: 128 }).notNull(), // e.g. "PORTFOLIO_ANALYSIS", "MARKETING"
  consentGiven: boolean("consent_given").notNull(),
  version: varchar("version", { length: 16 }).notNull(),
  ipAddress: varchar("ip_address", { length: 45 }),
  userAgent: text("user_agent"),
  withdrawnAt: timestamp("withdrawn_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// ============================================================================
// 3. MASTER SCHEME & MARKET DATA (TXN-01, HLD-02)
// ============================================================================

export const amcs = mysqlTable("amcs", {
  id: int("id").autoincrement().primaryKey(),
  amcCode: varchar("amc_code", { length: 32 }).notNull().unique(),
  name: varchar("name", { length: 255 }).notNull(),
  rtaType: mysqlEnum("rta_type", ["CAMS", "KFINTECH"]), // not in the AMFI file; filled by operations
  active: boolean("active").default(true).notNull(),
});

export const schemes = mysqlTable("schemes", {
  id: int("id").autoincrement().primaryKey(),
  amcId: int("amc_id").notNull(),
  amfiCode: varchar("amfi_code", { length: 32 }).notNull().unique(),
  isin: varchar("isin", { length: 32 }),
  schemeName: varchar("scheme_name", { length: 255 }).notNull(),
  category: mysqlEnum("category", ["EQUITY", "DEBT", "HYBRID", "SOLUTION", "OTHER"]).notNull(),
  subCategory: varchar("sub_category", { length: 64 }).notNull(), // e.g. "Large Cap", "ELSS", "Liquid"
  planType: mysqlEnum("plan_type", ["REGULAR"]).default("REGULAR").notNull(), // Distributor distributes Regular only
  optionType: mysqlEnum("option_type", ["GROWTH", "IDCW_PAYOUT", "IDCW_REINVESTMENT"]).notNull(),
  // Not in the AMFI NAV file. Empty until a scheme data provider supplies them; never guess.
  riskometerLevel: int("riskometer_level"), // 1 (Low) to 6 (Very High)
  minLumpsumAmount: decimal("min_lumpsum_amount", { precision: 12, scale: 2 }),
  minSipAmount: decimal("min_sip_amount", { precision: 12, scale: 2 }),
  expenseRatio: decimal("expense_ratio", { precision: 6, scale: 3 }),
  aumCrore: decimal("aum_crore", { precision: 14, scale: 2 }),
  benchmarkName: varchar("benchmark_name", { length: 255 }),
  benchmarkCode: varchar("benchmark_code", { length: 64 }),
  fundManager: varchar("fund_manager", { length: 255 }),
  inceptionDate: date("inception_date", { mode: "string" }),
  exitLoad: varchar("exit_load", { length: 500 }),
  investmentObjective: text("investment_objective"),
  detailsSource: varchar("details_source", { length: 64 }),
  detailsUpdatedAt: timestamp("details_updated_at"),
  purchaseAllowed: boolean("purchase_allowed").default(true).notNull(),
  sipAllowed: boolean("sip_allowed").default(true).notNull(),
  cutoffTime: varchar("cutoff_time", { length: 8 }).default("14:00").notNull(), // "14:00" or "12:30"
  exitLoadJson: json("exit_load_json"),
  active: boolean("active").default(true).notNull(),
});

export const navHistory = mysqlTable("nav_history", {
  id: int("id").autoincrement().primaryKey(),
  schemeId: int("scheme_id").notNull(),
  navDate: timestamp("nav_date").notNull(),
  navValue: decimal("nav_value", { precision: 12, scale: 4 }).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// ============================================================================
// 4. FOLIOS & HOLDINGS (HLD-01, HLD-03)
// ============================================================================

export const folios = mysqlTable("folios", {
  id: int("id").autoincrement().primaryKey(),
  folioNumber: varchar("folio_number", { length: 64 }).notNull(),
  amcId: int("amc_id").notNull(),
  investorId: int("investor_id").notNull(),
  partnerId: int("partner_id"), // Null for Surgam Direct
  holdingMode: mysqlEnum("holding_mode", ["SINGLE", "JOINT", "ANYONE_SURVIVOR"]).default("SINGLE").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [uniqueIndex("folios_amc_number_uq").on(t.amcId, t.folioNumber), index("folios_investor_idx").on(t.investorId)]);

export const holdings = mysqlTable("holdings", {
  id: int("id").autoincrement().primaryKey(),
  folioId: int("folio_id").notNull(),
  schemeId: int("scheme_id").notNull(),
  investorId: int("investor_id").notNull(),
  units: decimal("units", { precision: 18, scale: 4 }).default("0.0000").notNull(),
  currentValue: decimal("current_value", { precision: 14, scale: 2 }).default("0.00").notNull(),
  investedValue: decimal("invested_value", { precision: 14, scale: 2 }).default("0.00").notNull(),
  averageNav: decimal("average_nav", { precision: 12, scale: 4 }),
  xirr: decimal("xirr", { precision: 9, scale: 2 }),
  lastNav: decimal("last_nav", { precision: 12, scale: 4 }),
  lastSyncedAt: timestamp("last_synced_at").defaultNow().notNull(),
}, (t) => [uniqueIndex("holdings_folio_scheme_uq").on(t.folioId, t.schemeId), index("holdings_investor_idx").on(t.investorId)]);

// ============================================================================
// 5. TRANSACTIONS & RECURRING PLANS (TXN-02, TXN-03, TXN-04)
// ============================================================================

export const mandates = mysqlTable("mandates", {
  id: int("id").autoincrement().primaryKey(),
  investorId: int("investor_id").notNull(),
  bankAccountId: int("bank_account_id").notNull(),
  mandateType: mysqlEnum("mandate_type", ["UPI_AUTOPAY", "E_NACH"]).notNull(),
  umrn: varchar("umrn", { length: 64 }), // NPCI Mandate identifier
  providerRef: varchar("provider_ref", { length: 128 }).unique(),
  authorisationUrl: varchar("authorisation_url", { length: 1024 }),
  maxAmount: decimal("max_amount", { precision: 12, scale: 2 }).notNull(),
  startDate: timestamp("start_date").notNull(),
  endDate: timestamp("end_date"),
  status: mysqlEnum("status", ["PENDING", "ACTIVE", "PAUSED", "REJECTED", "CANCELLED"]).default("PENDING").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [index("mandates_investor_idx").on(t.investorId)]);

// What the investor confirms with one OTP: one or more funds bought, started or redeemed together.
// Each fund is a row in `orders` (exchanges accept one scheme per order).
export const orderBaskets = mysqlTable("order_baskets", {
  id: int("id").autoincrement().primaryKey(),
  reference: varchar("reference", { length: 32 }).notNull().unique(),
  investorId: int("investor_id").notNull(),
  partnerId: int("partner_id"),
  mode: mysqlEnum("mode", ["SIP", "LUMPSUM", "REDEMPTION"]).notNull(),
  goalId: int("goal_id"),
  totalAmount: decimal("total_amount", { precision: 14, scale: 2 }), // empty for a redemption by units
  status: mysqlEnum("status", ["PENDING", "PROCESSING", "SUCCESSFUL", "FAILED"]).default("PENDING").notNull(),
  firstDebitOn: date("first_debit_on", { mode: "string" }),
  expectedPayoutOn: date("expected_payout_on", { mode: "string" }),
  otpChallengeId: int("otp_challenge_id").notNull().unique(), // one code confirms one order
  idempotencyKey: varchar("idempotency_key", { length: 128 }).notNull(),
  requestHash: varchar("request_hash", { length: 64 }).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
}, (t) => [
  uniqueIndex("order_baskets_idempotency_uq").on(t.investorId, t.idempotencyKey),
  index("order_baskets_investor_status_idx").on(t.investorId, t.status),
]);

export const orders = mysqlTable("orders", {
  id: int("id").autoincrement().primaryKey(),
  orderNumber: varchar("order_number", { length: 64 }).notNull().unique(),
  basketId: int("basket_id"), // empty for orders created outside the app
  goalId: int("goal_id"),
  exchangeRefId: varchar("exchange_ref_id", { length: 64 }),
  // Where the investor confirms this order with the fund house. Set while the exchange waits for it.
  authUrl: varchar("auth_url", { length: 512 }),
  investorId: int("investor_id").notNull(),
  partnerId: int("partner_id"),
  folioId: int("folio_id"),
  schemeId: int("scheme_id").notNull(),
  orderType: mysqlEnum("order_type", [
    "PURCHASE",
    "SIP",
    "REDEMPTION",
    "SWITCH",
    "STP",
    "SWP",
    "CANCELLATION",
  ]).notNull(),
  amount: decimal("amount", { precision: 14, scale: 2 }),
  units: decimal("units", { precision: 18, scale: 4 }),
  approvalStatus: mysqlEnum("approval_status", ["PENDING_APPROVAL", "APPROVED", "REJECTED", "EXPIRED"]).default("PENDING_APPROVAL").notNull(),
  approvedAt: timestamp("approved_at"),
  approvalChannel: mysqlEnum("approval_channel", ["WHATSAPP_OTP", "SMS_OTP", "APP_BIOMETRIC"]),
  suitabilityStatus: mysqlEnum("suitability_status", ["PASSED", "OVERRIDDEN_WITH_CONSENT", "BLOCKED", "NOT_ASSESSED"]).notNull(),
  exchangeStatus: mysqlEnum("exchange_status", [
    "QUEUED",
    "SUBMITTED",
    "ACCEPTED",
    "REJECTED",
    "ALLOTTED",
    "FAILED",
  ]).default("QUEUED").notNull(),
  rejectionReason: text("rejection_reason"),
  allottedUnits: decimal("allotted_units", { precision: 18, scale: 4 }),
  allottedNav: decimal("allotted_nav", { precision: 12, scale: 4 }),
  allottedAmount: decimal("allotted_amount", { precision: 14, scale: 2 }),
  allottedOn: date("allotted_on", { mode: "string" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("orders_basket_idx").on(t.basketId),
  index("orders_investor_idx").on(t.investorId),
  index("orders_exchange_status_idx").on(t.exchangeStatus),
]);

export const recurringPlans = mysqlTable("recurring_plans", {
  id: int("id").autoincrement().primaryKey(),
  planType: mysqlEnum("plan_type", ["SIP", "STP", "SWP"]).notNull(),
  orderId: int("order_id"), // the order that started this plan
  goalId: int("goal_id"),
  investorId: int("investor_id").notNull(),
  partnerId: int("partner_id"),
  folioId: int("folio_id"),
  schemeId: int("scheme_id").notNull(),
  targetSchemeId: int("target_scheme_id"), // For STP
  mandateId: int("mandate_id"),
  frequency: mysqlEnum("frequency", ["MONTHLY", "QUARTERLY"]).default("MONTHLY").notNull(),
  executionDay: int("execution_day").notNull(), // Day of month (e.g. 15)
  amount: decimal("amount", { precision: 12, scale: 2 }).notNull(),
  stepUpPct: decimal("step_up_pct", { precision: 5, scale: 2 }).default("0.00"),
  stepUpFrequencyMonths: int("step_up_frequency_months").default(12),
  nextRunDate: timestamp("next_run_date").notNull(),
  startDate: date("start_date", { mode: "string" }),
  pausedUntil: date("paused_until", { mode: "string" }),
  stoppedAt: timestamp("stopped_at"),
  stopReason: varchar("stop_reason", { length: 255 }),
  status: mysqlEnum("status", ["ACTIVE", "PAUSED", "STOPPED"]).default("ACTIVE").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [index("recurring_plans_investor_idx").on(t.investorId), index("recurring_plans_due_idx").on(t.status, t.nextRunDate)]);

export const sipInstalments = mysqlTable("sip_instalments", {
  id: int("id").autoincrement().primaryKey(),
  planId: int("plan_id").notNull(),
  investorId: int("investor_id").notNull(),
  orderNumber: varchar("order_number", { length: 64 }).notNull().unique(),
  instalmentNo: int("instalment_no").notNull(),
  dueOn: date("due_on", { mode: "string" }).notNull(),
  amount: decimal("amount", { precision: 12, scale: 2 }).notNull(),
  status: mysqlEnum("status", ["DUE", "PAID", "SUBMITTED", "ALLOTTED", "FAILED", "SKIPPED"]).default("DUE").notNull(),
  exchangeRefId: varchar("exchange_ref_id", { length: 64 }),
  failureReason: varchar("failure_reason", { length: 500 }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("sip_instalments_plan_due_uq").on(t.planId, t.dueOn), // a day's run can repeat safely
  index("sip_instalments_status_idx").on(t.status),
]);

// Belongs to one lump-sum basket or one SIP instalment.
export const payments = mysqlTable("payments", {
  id: int("id").autoincrement().primaryKey(),
  reference: varchar("reference", { length: 64 }).notNull().unique(),
  investorId: int("investor_id").notNull(),
  basketId: int("basket_id").unique(),
  sipInstalmentId: int("sip_instalment_id").unique(),
  bankAccountId: int("bank_account_id").notNull(),
  mandateId: int("mandate_id"),
  method: mysqlEnum("method", ["UPI", "NET_BANKING", "MANDATE"]).notNull(),
  amount: decimal("amount", { precision: 14, scale: 2 }).notNull(),
  status: mysqlEnum("status", ["PENDING", "SUCCESS", "FAILED"]).default("PENDING").notNull(),
  providerRef: varchar("provider_ref", { length: 128 }).unique(),
  paymentUrl: varchar("payment_url", { length: 1024 }),
  failureReason: varchar("failure_reason", { length: 500 }),
  paidAt: timestamp("paid_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [index("payments_status_idx").on(t.status)]);

// Units confirmed by the exchange or registrar. The only source for holdings. Never updated or deleted.
export const transactions = mysqlTable("transactions", {
  id: int("id").autoincrement().primaryKey(),
  investorId: int("investor_id").notNull(),
  folioId: int("folio_id").notNull(),
  schemeId: int("scheme_id").notNull(),
  orderId: int("order_id"),
  sipInstalmentId: int("sip_instalment_id"),
  goalId: int("goal_id"),
  type: mysqlEnum("type", ["PURCHASE", "SIP", "REDEMPTION", "SWITCH_IN", "SWITCH_OUT"]).notNull(),
  tradeDate: date("trade_date", { mode: "string" }).notNull(),
  amount: decimal("amount", { precision: 14, scale: 2 }).notNull(),
  units: decimal("units", { precision: 18, scale: 4 }).notNull(),
  nav: decimal("nav", { precision: 12, scale: 4 }).notNull(),
  source: varchar("source", { length: 32 }).notNull(),
  sourceRef: varchar("source_ref", { length: 128 }).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("transactions_source_uq").on(t.source, t.sourceRef),
  index("transactions_investor_date_idx").on(t.investorId, t.tradeDate),
]);

// Investor goals used by Explore > Goal planning (mirrors the API's Goal type).
export const investmentGoals = mysqlTable("investment_goals", {
  id: int("id").autoincrement().primaryKey(),
  investorId: int("investor_id").notNull(),
  name: varchar("name", { length: 60 }).notNull(),
  kind: varchar("kind", { length: 40 }).notNull(),
  targetToday: decimal("target_today", { precision: 14, scale: 2 }).notNull(),
  years: int("years").notNull(),
  inflationPct: decimal("inflation_pct", { precision: 5, scale: 2 }).notNull(),
  returnPct: decimal("return_pct", { precision: 5, scale: 2 }).notNull(),
  targetYear: int("target_year"),
  targetAmount: decimal("target_amount", { precision: 14, scale: 2 }), // inflation-adjusted
  requiredMonthlySip: decimal("required_monthly_sip", { precision: 12, scale: 2 }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [index("investment_goals_investor_idx").on(t.investorId)]);

// The funds an advisor has chosen for a goal. Current lines (validTo empty) add up to 100.
export const goalPlanLines = mysqlTable("goal_plan_lines", {
  id: int("id").autoincrement().primaryKey(),
  goalId: int("goal_id").notNull(),
  schemeId: int("scheme_id").notNull(),
  sharePct: decimal("share_pct", { precision: 5, scale: 2 }).notNull(),
  setByUserId: int("set_by_user_id"),
  validTo: timestamp("valid_to"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [index("goal_plan_lines_goal_idx").on(t.goalId)]);

// The investor's agreed mix. Drives the rebalance banner.
export const targetAllocations = mysqlTable("target_allocations", {
  id: int("id").autoincrement().primaryKey(),
  investorId: int("investor_id").notNull(),
  assetClass: varchar("asset_class", { length: 32 }).notNull(),
  targetPct: decimal("target_pct", { precision: 5, scale: 2 }).notNull(),
  setByUserId: int("set_by_user_id"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [uniqueIndex("target_allocations_investor_class_uq").on(t.investorId, t.assetClass)]);

// ============================================================================
// 6. SURVEILLANCE, COMPLIANCE & BROKERAGE (CMP-01..07, PAY-01..06)
// ============================================================================

export const complianceAlerts = mysqlTable("compliance_alerts", {
  id: int("id").autoincrement().primaryKey(),
  alertType: mysqlEnum("alert_type", [
    "RISK_MISMATCH",
    "CHURN_SWITCH_UNDER_12M",
    "REDEMPTION_POST_BANK_CHANGE",
    "AML_HIGH_VALUE",
    "PARTNER_REGISTRATION_LAPSE",
    "CHANNEL_CONFLICT_ATTEMPT",
  ]).notNull(),
  severity: mysqlEnum("severity", ["LOW", "MEDIUM", "HIGH", "CRITICAL"]).notNull(),
  investorId: int("investor_id"),
  partnerId: int("partner_id"),
  orderId: int("order_id"),
  detailsJson: json("details_json").notNull(),
  reviewedByUserId: int("reviewed_by_user_id"),
  resolutionNote: text("resolution_note"),
  status: mysqlEnum("status", ["OPEN", "INVESTIGATING", "RESOLVED", "REPORTED_TO_PO"]).default("OPEN").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const partnerPayoutStatements = mysqlTable("partner_payout_statements", {
  id: int("id").autoincrement().primaryKey(),
  partnerId: int("partner_id").notNull(),
  periodMonth: varchar("period_month", { length: 7 }).notNull(), // YYYY-MM
  grossBrokerage: decimal("gross_brokerage", { precision: 14, scale: 2 }).notNull(),
  partnerSharePct: decimal("partner_share_pct", { precision: 5, scale: 2 }).notNull(),
  calculatedPayout: decimal("calculated_payout", { precision: 14, scale: 2 }).notNull(),
  platformFeeDeduction: decimal("platform_fee_deduction", { precision: 10, scale: 2 }).default("0.00"),
  tdsDeducted: decimal("tds_deducted", { precision: 10, scale: 2 }).notNull(),
  gstAmount: decimal("gst_amount", { precision: 10, scale: 2 }).default("0.00"),
  clawbackAdjustments: decimal("clawback_adjustments", { precision: 10, scale: 2 }).default("0.00"),
  netDisbursed: decimal("net_disbursed", { precision: 14, scale: 2 }).notNull(),
  disbursementBankRef: varchar("disbursement_bank_ref", { length: 64 }),
  status: mysqlEnum("status", ["CALCULATED", "DISPUTED", "CHECKED", "DISBURSED"]).default("CALCULATED").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const immutableAuditLogs = mysqlTable("immutable_audit_logs", {
  id: int("id").autoincrement().primaryKey(),
  actorUserId: int("actor_user_id").notNull(),
  actorRole: varchar("actor_role", { length: 32 }).notNull(),
  action: varchar("action", { length: 64 }).notNull(), // "VIEW", "ORDER_INITIATED", "CONSENT_RECORDED", "OVERRIDE"
  entityName: varchar("entity_name", { length: 64 }).notNull(),
  entityId: varchar("entity_id", { length: 64 }).notNull(),
  ipAddress: varchar("ip_address", { length: 45 }),
  userAgent: text("user_agent"),
  stateHash: varchar("state_hash", { length: 128 }).notNull(), // SHA-256 state signature
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// ============================================================================
// 7. MOBILE APP: SIGN-IN, KYC, FUND EXTRAS, SUPPORT
// ============================================================================

export const userCredentials = mysqlTable("user_credentials", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("user_id").notNull().unique(),
  username: varchar("username", { length: 40 }).notNull().unique(), // stored in lower case
  passwordHash: varchar("password_hash", { length: 255 }).notNull(),
  passwordChangedAt: timestamp("password_changed_at").defaultNow().notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const userSessions = mysqlTable("user_sessions", {
  id: int("id").autoincrement().primaryKey(),
  publicId: varchar("public_id", { length: 36 }).notNull().unique(),
  userId: int("user_id").notNull(),
  ipAddress: varchar("ip_address", { length: 45 }),
  userAgent: varchar("user_agent", { length: 255 }),
  expiresAt: timestamp("expires_at").notNull(),
  revokedAt: timestamp("revoked_at"),
  revokedReason: varchar("revoked_reason", { length: 32 }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [index("user_sessions_user_idx").on(t.userId)]);

// Each refresh token works once. Using one twice revokes the session.
export const refreshTokens = mysqlTable("refresh_tokens", {
  id: int("id").autoincrement().primaryKey(),
  sessionId: int("session_id").notNull(),
  tokenHash: varchar("token_hash", { length: 64 }).notNull().unique(),
  expiresAt: timestamp("expires_at").notNull(),
  usedAt: timestamp("used_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [index("refresh_tokens_session_idx").on(t.sessionId)]);

export const otpChallenges = mysqlTable("otp_challenges", {
  id: int("id").autoincrement().primaryKey(),
  publicId: varchar("public_id", { length: 36 }).notNull().unique(),
  purpose: mysqlEnum("purpose", ["REGISTRATION", "LOGIN", "PASSWORD_RESET", "ORDER"]).notNull(),
  userId: int("user_id"), // empty for a registration, and for a reset asked for an unknown account
  otpHash: varchar("otp_hash", { length: 64 }).notNull(),
  maskedDestination: varchar("masked_destination", { length: 32 }).notNull(),
  payloadEncrypted: text("payload_encrypted"), // registration details, until the mobile is verified
  contextHash: varchar("context_hash", { length: 64 }), // the exact order this code confirms
  attempts: int("attempts").default(0).notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  consumedAt: timestamp("consumed_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [index("otp_challenges_user_idx").on(t.userId, t.purpose), index("otp_challenges_expiry_idx").on(t.expiresAt)]);

// Fixed-window request counters shared by all API instances.
export const rateLimits = mysqlTable("rate_limits", {
  bucket: varchar("bucket", { length: 128 }).primaryKey(),
  hits: int("hits").default(0).notNull(),
  expiresAt: timestamp("expires_at").notNull(),
}, (t) => [index("rate_limits_expiry_idx").on(t.expiresAt)]);

export const jobLocks = mysqlTable("job_locks", {
  name: varchar("name", { length: 64 }).primaryKey(),
  lockedUntil: timestamp("locked_until").notNull(),
});

// One member sees another's portfolio only while that person's row is GRANTED.
export const familyGroupMembers = mysqlTable("family_group_members", {
  id: int("id").autoincrement().primaryKey(),
  familyGroupId: int("family_group_id").notNull(),
  investorId: int("investor_id").notNull(),
  displayName: varchar("display_name", { length: 100 }).notNull(),
  relationship: varchar("relationship", { length: 64 }),
  accessStatus: mysqlEnum("access_status", ["INVITED", "GRANTED", "REVOKED"]).default("INVITED").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [uniqueIndex("family_group_members_uq").on(t.familyGroupId, t.investorId), index("family_group_members_investor_idx").on(t.investorId)]);

export const kycApplications = mysqlTable("kyc_applications", {
  id: int("id").autoincrement().primaryKey(),
  reference: varchar("reference", { length: 32 }).notNull().unique(),
  userId: int("user_id").notNull().unique(),
  status: mysqlEnum("status", [
    "NOT_STARTED",
    "OTP_SENT",
    "SELFIE_REQUIRED",
    "READY_TO_SUBMIT",
    "UNDER_REVIEW",
    "COMPLETED",
    "REJECTED",
  ]).default("NOT_STARTED").notNull(),
  panEncrypted: varchar("pan_encrypted", { length: 255 }),
  panMasked: varchar("pan_masked", { length: 16 }),
  panHash: varchar("pan_hash", { length: 64 }),
  aadhaarLast4: varchar("aadhaar_last4", { length: 4 }), // the full number is never stored
  otpSentTo: varchar("otp_sent_to", { length: 32 }),
  otpAttempts: int("otp_attempts").default(0).notNull(),
  providerRef: varchar("provider_ref", { length: 128 }).unique(),
  detailsEncrypted: text("details_encrypted"), // name, date of birth, gender, address, source
  selfieKey: varchar("selfie_key", { length: 128 }),
  selfieSha256: varchar("selfie_sha256", { length: 64 }),
  faceMatchScore: decimal("face_match_score", { precision: 5, scale: 2 }),
  rejectionReason: varchar("rejection_reason", { length: 500 }),
  submittedAt: timestamp("submitted_at"),
  decidedAt: timestamp("decided_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
}, (t) => [index("kyc_applications_status_idx").on(t.status)]);

export const kycStatusHistory = mysqlTable("kyc_status_history", {
  id: int("id").autoincrement().primaryKey(),
  applicationId: int("application_id").notNull(),
  fromStatus: varchar("from_status", { length: 32 }),
  toStatus: varchar("to_status", { length: 32 }).notNull(),
  reason: varchar("reason", { length: 500 }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [index("kyc_status_history_application_idx").on(t.applicationId)]);

export const watchlistItems = mysqlTable("watchlist_items", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("user_id").notNull(),
  schemeId: int("scheme_id").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [uniqueIndex("watchlist_items_user_scheme_uq").on(t.userId, t.schemeId)]);

// Returns worked out from NAV history, so fund lists never wait for the history service.
export const schemeReturns = mysqlTable("scheme_returns", {
  amfiCode: varchar("amfi_code", { length: 32 }).primaryKey(),
  navDate: date("nav_date", { mode: "string" }), // empty when no history was found
  metricsJson: json("metrics_json").notNull(),
  updatedAt: timestamp("updated_at").notNull(),
});

// Feeds Featured funds and the advisor note. An empty partnerId means the whole firm.
export const schemeRecommendations = mysqlTable("scheme_recommendations", {
  id: int("id").autoincrement().primaryKey(),
  schemeId: int("scheme_id").notNull(),
  partnerId: int("partner_id"),
  note: varchar("note", { length: 500 }),
  isCorePick: boolean("is_core_pick").default(false).notNull(),
  sortOrder: int("sort_order").default(0).notNull(),
  validTo: date("valid_to", { mode: "string" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [index("scheme_recommendations_scheme_idx").on(t.schemeId)]);

// One quarterly fund review. Approving it makes its shelf the only funds that may be recommended.
export const shelfReviews = mysqlTable("shelf_reviews", {
  id: int("id").autoincrement().primaryKey(),
  sourceName: varchar("source_name", { length: 255 }).notNull(), // the file the numbers came from
  status: mysqlEnum("status", ["DRAFT", "APPROVED"]).default("DRAFT").notNull(),
  approvedBy: varchar("approved_by", { length: 255 }), // a name: staff have no sign-in yet
  approvedAt: timestamp("approved_at"),
  validTo: date("valid_to", { mode: "string" }),
  rulesVersion: int("rules_version"), // the fund scoring rules it was scored under; empty means 1
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// The fund scoring rules, kept as data so the advisory team can change them without a release: the
// settings, the score weights, the filters, the categories scored and their benchmarks, and the funds
// that stand in for index values. Each change is a new version: copy the one in use, edit the draft,
// check it, activate it. A version that has been in use is never edited, because drafts and shelves
// scored under it are explained by it. npm run shelf -- rules help
export const fundScoringVersions = mysqlTable("fund_scoring_versions", {
  id: int("id").autoincrement().primaryKey(),
  version: int("version").notNull(),
  status: mysqlEnum("status", ["DRAFT", "ACTIVE", "RETIRED"]).default("DRAFT").notNull(),
  minCoverage: int("min_coverage").notNull(), // % of the weight that needs real numbers before a score is given
  shelfSize: int("shelf_size").notNull(), // funds per category on the shelf, at most
  minShelfScore: int("min_shelf_score"), // a fund under it stays off the shelf; empty for no minimum
  cheapestTerPct: int("cheapest_ter_pct"), // a fund's TER must be among the cheapest this % of its category; empty for no filter
  shelfValidMonths: int("shelf_valid_months").notNull(), // how long a signed-off shelf lasts
  factsMaxAgeDays: int("facts_max_age_days").notNull(), // older numbers from fund_facts are not used
  riskFreeAmfiCode: varchar("risk_free_amfi_code", { length: 32 }).notNull(), // the fund whose returns stand for the risk-free rate
  note: varchar("note", { length: 255 }), // what changed in this version
  approvedBy: varchar("approved_by", { length: 255 }),
  activatedAt: timestamp("activated_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [uniqueIndex("fund_scoring_versions_version_idx").on(t.version)]);

/** What makes up a score. The weights of each model add up to 100. */
export const fundScoringFactors = mysqlTable("fund_scoring_factors", {
  id: int("id").autoincrement().primaryKey(),
  version: int("version").notNull(),
  model: mysqlEnum("model", ["EQUITY", "DEBT"]).notNull(),
  measure: varchar("measure", { length: 32 }).notNull(), // such as sortino; see MEASURES in server/api/fundScore.ts
  weight: int("weight").notNull(),
  lowerIsBetter: boolean("lower_is_better").default(false).notNull(),
}, (t) => [uniqueIndex("fund_scoring_factors_measure_idx").on(t.version, t.model, t.measure)]);

/** Minimums a fund must meet to go on the shelf. A fund without the number fails too. */
export const fundScoringFilters = mysqlTable("fund_scoring_filters", {
  id: int("id").autoincrement().primaryKey(),
  version: int("version").notNull(),
  model: mysqlEnum("model", ["EQUITY", "DEBT"]).notNull(),
  measure: varchar("measure", { length: 32 }).notNull(), // trackRecord in years, aum in crore, managerTenure in years
  minValue: decimal("min_value", { precision: 12, scale: 2 }).notNull(),
}, (t) => [uniqueIndex("fund_scoring_filters_measure_idx").on(t.version, t.model, t.measure)]);

/** The SEBI categories that are scored. A category not listed (hybrid, index, sectoral) is not scored. */
export const fundScoringCategories = mysqlTable("fund_scoring_categories", {
  id: int("id").autoincrement().primaryKey(),
  version: int("version").notNull(),
  category: varchar("category", { length: 64 }).notNull(), // AMFI's name; old and new names of a category count as one
  model: mysqlEnum("model", ["EQUITY", "DEBT"]).notNull(),
  benchmarkJson: json("benchmark_json"), // equity: index code -> share, adding up to 1, such as {"NIFTY_100_TRI": 1}
}, (t) => [uniqueIndex("fund_scoring_categories_category_idx").on(t.version, t.category)]);

/** The index fund whose returns stand in for an index while benchmark_index_values has no values for it. */
export const fundScoringIndices = mysqlTable("fund_scoring_indices", {
  id: int("id").autoincrement().primaryKey(),
  version: int("version").notNull(),
  code: varchar("code", { length: 32 }).notNull(), // as in benchmark_index_values, such as NIFTY_100_TRI
  standInAmfiCode: varchar("stand_in_amfi_code", { length: 32 }).notNull(), // a Direct plan that tracks the index
  standInName: varchar("stand_in_name", { length: 255 }).notNull(),
}, (t) => [uniqueIndex("fund_scoring_indices_code_idx").on(t.version, t.code)]);

// Every fund in a review, also those that failed, so a decision can be explained later.
export const fundScores = mysqlTable("fund_scores", {
  id: int("id").autoincrement().primaryKey(),
  reviewId: int("review_id").notNull(),
  amfiCode: varchar("amfi_code", { length: 32 }),
  fundName: varchar("fund_name", { length: 255 }).notNull(),
  category: varchar("category", { length: 64 }).notNull(),
  model: mysqlEnum("model", ["EQUITY", "DEBT"]).notNull(),
  measuresJson: json("measures_json").notNull(),
  percentilesJson: json("percentiles_json").notNull(), // 100 is the best in the category
  failuresJson: json("failures_json").notNull(),
  score: decimal("score", { precision: 5, scale: 2 }), // 0 to 100; empty when a factor is missing
  categoryRank: int("category_rank"), // among the funds that pass every filter
  onShelf: boolean("on_shelf").default(false).notNull(),
}, (t) => [index("fund_scores_review_idx").on(t.reviewId)]);

// What no free source publishes: manager tenure, portfolio and style. Loaded from a sheet for now; a
// data provider can fill the same table.
export const fundFacts = mysqlTable("fund_facts", {
  amfiCode: varchar("amfi_code", { length: 32 }).primaryKey(),
  factsJson: json("facts_json").notNull(),
  sourceName: varchar("source_name", { length: 255 }).notNull(),
  asOf: date("as_of", { mode: "string" }).notNull(),
});

// Feeds "Advisor service share" on the fund page.
export const schemeCommissionRates = mysqlTable("scheme_commission_rates", {
  id: int("id").autoincrement().primaryKey(),
  schemeId: int("scheme_id").notNull(),
  trailPct: decimal("trail_pct", { precision: 6, scale: 3 }).notNull(),
  effectiveFrom: date("effective_from", { mode: "string" }).notNull(),
  effectiveTo: date("effective_to", { mode: "string" }),
}, (t) => [index("scheme_commission_rates_scheme_idx").on(t.schemeId)]);

export const benchmarkIndexValues = mysqlTable("benchmark_index_values", {
  id: int("id").autoincrement().primaryKey(),
  benchmarkCode: varchar("benchmark_code", { length: 64 }).notNull(),
  valueOn: date("value_on", { mode: "string" }).notNull(),
  closeValue: decimal("close_value", { precision: 14, scale: 4 }).notNull(),
}, (t) => [uniqueIndex("benchmark_index_values_uq").on(t.benchmarkCode, t.valueOn)]);

// Articles, legal pages and Sakhi's approved answers. A published row replaces the built-in text.
export const contentItems = mysqlTable("content_items", {
  id: int("id").autoincrement().primaryKey(),
  itemType: mysqlEnum("item_type", ["ARTICLE", "PAGE", "ASSISTANT_TOPIC"]).notNull(),
  slug: varchar("slug", { length: 80 }).notNull(),
  language: mysqlEnum("language", ["en", "hi", "mr"]).default("en").notNull(),
  version: int("version").default(1).notNull(),
  title: varchar("title", { length: 255 }).notNull(),
  summary: varchar("summary", { length: 500 }),
  iconKey: varchar("icon_key", { length: 64 }),
  bodyJson: json("body_json").notNull(),
  publishedAt: timestamp("published_at"), // empty while a draft
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [uniqueIndex("content_items_uq").on(t.itemType, t.slug, t.language, t.version)]);

export const supportConversations = mysqlTable("support_conversations", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("user_id").notNull().unique(),
  partnerId: int("partner_id"),
  status: mysqlEnum("status", ["OPEN", "CLOSED"]).default("OPEN").notNull(),
  lastMessageAt: timestamp("last_message_at").defaultNow().notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const supportMessages = mysqlTable("support_messages", {
  id: int("id").autoincrement().primaryKey(),
  conversationId: int("conversation_id").notNull(),
  senderType: mysqlEnum("sender_type", ["INVESTOR", "ADVISOR"]).notNull(),
  senderUserId: int("sender_user_id"),
  body: text("body").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [index("support_messages_conversation_idx").on(t.conversationId)]);

export const callbackRequests = mysqlTable("callback_requests", {
  id: int("id").autoincrement().primaryKey(),
  reference: varchar("reference", { length: 32 }).notNull().unique(),
  userId: int("user_id"), // empty when signed out
  mobile: varchar("mobile", { length: 15 }).notNull(),
  topic: varchar("topic", { length: 120 }).notNull(),
  slot: varchar("slot", { length: 120 }).notNull(), // as the investor saw it, e.g. "today, 4-6 PM"
  status: mysqlEnum("status", ["REQUESTED", "ASSIGNED", "DONE", "CANCELLED"]).default("REQUESTED").notNull(),
  assignedToUserId: int("assigned_to_user_id"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [index("callback_requests_status_idx").on(t.status)]);

// Every verified provider callback, stored before it is processed. A repeat is processed once.
export const providerEvents = mysqlTable("provider_events", {
  id: int("id").autoincrement().primaryKey(),
  provider: varchar("provider", { length: 32 }).notNull(),
  externalEventId: varchar("external_event_id", { length: 128 }).notNull(),
  eventType: varchar("event_type", { length: 64 }).notNull(),
  payloadEncrypted: mediumtext("payload_encrypted").notNull(),
  processedAt: timestamp("processed_at"),
  error: varchar("error", { length: 500 }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [uniqueIndex("provider_events_uq").on(t.provider, t.externalEventId)]);

// ============================================================================
// RELATIONAL CONNECTIONS (Relations between Tables)
// ============================================================================

export const usersRelations = relations(users, ({ one, many }) => ({
  investorProfile: one(investorProfiles, { fields: [users.id], references: [investorProfiles.userId] }),
  partnerProfile: one(partnerProfiles, { fields: [users.id], references: [partnerProfiles.userId] }),
  auditLogs: many(immutableAuditLogs),
  consents: many(dpdpConsentStore),
}));

export const partnerProfilesRelations = relations(partnerProfiles, ({ one, many }) => ({
  user: one(users, { fields: [partnerProfiles.userId], references: [users.id] }),
  clients: many(investorProfiles),
  orders: many(orders),
  folios: many(folios),
  payouts: many(partnerPayoutStatements),
}));

export const investorProfilesRelations = relations(investorProfiles, ({ one, many }) => ({
  user: one(users, { fields: [investorProfiles.userId], references: [users.id] }),
  partner: one(partnerProfiles, { fields: [investorProfiles.partnerId], references: [partnerProfiles.id] }),
  familyGroup: one(familyGroups, { fields: [investorProfiles.familyGroupId], references: [familyGroups.id] }),
  bankAccounts: many(bankAccounts),
  nominees: many(nominees),
  riskProfiles: many(riskProfiles),
  folios: many(folios),
  orders: many(orders),
  plans: many(recurringPlans),
}));

export const schemesRelations = relations(schemes, ({ one, many }) => ({
  amc: one(amcs, { fields: [schemes.amcId], references: [amcs.id] }),
  navs: many(navHistory),
  holdings: many(holdings),
  orders: many(orders),
}));

export const foliosRelations = relations(folios, ({ one, many }) => ({
  investor: one(investorProfiles, { fields: [folios.investorId], references: [investorProfiles.id] }),
  partner: one(partnerProfiles, { fields: [folios.partnerId], references: [partnerProfiles.id] }),
  amc: one(amcs, { fields: [folios.amcId], references: [amcs.id] }),
  holdings: many(holdings),
}));

export const ordersRelations = relations(orders, ({ one }) => ({
  investor: one(investorProfiles, { fields: [orders.investorId], references: [investorProfiles.id] }),
  partner: one(partnerProfiles, { fields: [orders.partnerId], references: [partnerProfiles.id] }),
  scheme: one(schemes, { fields: [orders.schemeId], references: [schemes.id] }),
  folio: one(folios, { fields: [orders.folioId], references: [folios.id] }),
}));
