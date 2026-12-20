import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/pg-core";
import { relations } from "drizzle-orm";

// ============================================================================
// 1. IDENTITY, USERS & ROLES (FND-01, FND-02, FND-03)
// ============================================================================

export const usersRoleEnum = pgEnum("users_role", ["INVESTOR", "PARTNER_MFD", "PARTNER_STAFF", "SURGAM_RM", "OPS_EXECUTIVE", "COMPLIANCE_OFFICER", "PRINCIPAL_OFFICER", "FINANCE_CONTROLLER", "PLATFORM_ADMIN"]);
export const usersStatusEnum = pgEnum("users_status", ["ACTIVE", "SUSPENDED", "BLOCKED"]);
export const usersLanguageEnum = pgEnum("users_language", ["en", "hi", "mr"]);
export const usersThemeEnum = pgEnum("users_theme", ["light", "dark", "rose"]);
export const users = pgTable("users", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  openId: varchar("open_id", { length: 64 }).unique(),
  mobile: varchar("mobile", { length: 15 }).notNull().unique(),
  email: varchar("email", { length: 320 }).unique(),
  name: varchar("name", { length: 255 }),
  role: usersRoleEnum("role").default("INVESTOR").notNull(),
  status: usersStatusEnum("status").default("ACTIVE").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().$onUpdate(() => new Date()).notNull(),
  lastSignedIn: timestamp("last_signed_in", { withTimezone: true }),
  language: usersLanguageEnum("language").default("en").notNull(),
  theme: usersThemeEnum("theme").default("light").notNull(),
});

export const familyGroups = pgTable("family_groups", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  primaryInvestorId: integer("primary_investor_id").notNull(),
  groupName: varchar("group_name", { length: 100 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const partnerProfilesModelTypeEnum = pgEnum("partner_profiles_model_type", ["MODEL_A", "MODEL_B"]);
export const partnerProfilesComplianceStatusEnum = pgEnum("partner_profiles_compliance_status", ["PENDING", "APPROVED", "SUSPENDED", "TERMINATED"]);
export const partnerProfiles = pgTable("partner_profiles", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  userId: integer("user_id").notNull().unique(),
  partnerCode: varchar("partner_code", { length: 32 }).notNull().unique(), // e.g., PTR_MUM_042
  businessName: varchar("business_name", { length: 255 }).notNull(),
  arn: varchar("arn", { length: 32 }).notNull().unique(),
  arnExpiryDate: timestamp("arn_expiry_date", { withTimezone: true }).notNull(),
  euin: varchar("euin", { length: 32 }).notNull(),
  nismNumber: varchar("nism_number", { length: 64 }).notNull(),
  nismExpiryDate: timestamp("nism_expiry_date", { withTimezone: true }).notNull(),
  phone: varchar("phone", { length: 15 }), // shown to clients as the advisor's contact number
  modelType: partnerProfilesModelTypeEnum("model_type").default("MODEL_A").notNull(), // A: Revenue Share, B: Platform Fee
  revenueSharePct: numeric("revenue_share_pct", { precision: 5, scale: 2 }).default("80.00"),
  platformFeeMonthly: numeric("platform_fee_monthly", { precision: 10, scale: 2 }).default("0.00"),
  foundingPartner: boolean("founding_partner").default(false).notNull(),
  complianceStatus: partnerProfilesComplianceStatusEnum("compliance_status").default("PENDING").notNull(),
  complianceApprovedAt: timestamp("compliance_approved_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const investorProfilesKraStatusEnum = pgEnum("investor_profiles_kra_status", ["VALIDATED", "REGISTERED", "ON_HOLD", "REJECTED", "NOT_CHECKED"]);
export const investorProfilesGenderEnum = pgEnum("investor_profiles_gender", ["MALE", "FEMALE", "OTHER"]);
export const investorProfilesTaxStatusEnum = pgEnum("investor_profiles_tax_status", ["RESIDENT_INDIVIDUAL", "NRI", "HUF", "MINOR"]);
export const investorProfiles = pgTable("investor_profiles", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  userId: integer("user_id").notNull().unique(),
  familyGroupId: integer("family_group_id"),
  channelTag: varchar("channel_tag", { length: 64 }).default("SURGAM_DIRECT").notNull(), // "SURGAM_DIRECT" or partnerCode
  partnerId: integer("partner_id"), // Foreign key to partner_profiles.id if partner client
  // PAN is empty until KYC completes. panHash is a keyed hash, so one PAN cannot open two accounts.
  panNumberEncrypted: varchar("pan_number_encrypted", { length: 255 }),
  panNumberMasked: varchar("pan_number_masked", { length: 16 }), // e.g. "******234F"
  panHash: varchar("pan_hash", { length: 64 }).unique(),
  kraStatus: investorProfilesKraStatusEnum("kra_status").default("NOT_CHECKED").notNull(),
  dateOfBirth: date("date_of_birth", { mode: "string" }),
  gender: investorProfilesGenderEnum("gender"),
  taxStatus: investorProfilesTaxStatusEnum("tax_status").default("RESIDENT_INDIVIDUAL").notNull(),
  pepFlag: boolean("pep_flag").default(false).notNull(), // Politically Exposed Person
  vulnerableFlag: boolean("vulnerable_flag").default(false).notNull(), // Age > 60 or declared distress
  nextReviewOn: date("next_review_on", { mode: "string" }),
  nomineeOptOutAt: timestamp("nominee_opt_out_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

// What an exchange needs to know about the investor beyond KYC (occupation, income, address, FATCA answers).
// Values are our own neutral codes; the exchange layer translates them. One row per investor.
export const investorExchangeProfilesOccupationEnum = pgEnum("investor_exchange_profiles_occupation", ["BUSINESS", "SERVICE", "PROFESSIONAL", "AGRICULTURE", "RETIRED", "HOUSEWIFE", "STUDENT", "OTHER"]);
export const investorExchangeProfilesIncomeSlabEnum = pgEnum("investor_exchange_profiles_income_slab", ["BELOW_1_LAKH", "1_TO_5_LAKH", "5_TO_10_LAKH", "10_TO_25_LAKH", "25_LAKH_TO_1_CRORE", "ABOVE_1_CRORE"]);
export const investorExchangeProfilesSourceOfWealthEnum = pgEnum("investor_exchange_profiles_source_of_wealth", ["SALARY", "BUSINESS_INCOME", "GIFT", "ANCESTRAL_PROPERTY", "RENTAL_INCOME", "PRIZE_MONEY", "ROYALTY", "OTHER"]);
export const investorExchangeProfilesPepStatusEnum = pgEnum("investor_exchange_profiles_pep_status", ["NO", "YES", "RELATIVE"]);
export const investorExchangeProfiles = pgTable("investor_exchange_profiles", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  investorId: integer("investor_id").notNull().unique(),
  occupation: investorExchangeProfilesOccupationEnum("occupation").notNull(),
  incomeSlab: investorExchangeProfilesIncomeSlabEnum("income_slab").notNull(),
  sourceOfWealth: investorExchangeProfilesSourceOfWealthEnum("source_of_wealth").notNull(),
  pepStatus: investorExchangeProfilesPepStatusEnum("pep_status").default("NO").notNull(),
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
  fatcaConfirmedAt: timestamp("fatca_confirmed_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().$onUpdate(() => new Date()).notNull(),
});

// Every call to the exchange: written before it is sent and completed when the reply (or the silence) is known.
// Requests and replies are encrypted, and passwords and session tokens are removed before they get here.
export const bseRequestsStatusEnum = pgEnum("bse_requests_status", ["SENT", "OK", "FAILED", "UNKNOWN"]);
export const bseRequests = pgTable("bse_requests", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  correlationId: varchar("correlation_id", { length: 40 }).notNull().unique(),
  service: varchar("service", { length: 32 }).notNull(),
  operation: varchar("operation", { length: 64 }).notNull(),
  reference: varchar("reference", { length: 64 }), // our order number, client code and so on
  url: varchar("url", { length: 255 }).notNull(),
  // SENT until the reply is known. UNKNOWN means we do not know whether BSE acted: look before sending again.
  status: bseRequestsStatusEnum("status").default("SENT").notNull(),
  httpStatus: integer("http_status"),
  requestEncrypted: text("request_encrypted").notNull(),
  responseEncrypted: text("response_encrypted"),
  error: varchar("error", { length: 255 }),
  durationMs: integer("duration_ms"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  completedAt: timestamp("completed_at", { withTimezone: true }),
}, (t) => [index("bse_requests_reference_idx").on(t.reference), index("bse_requests_status_idx").on(t.status)]);

// ============================================================================
// 2. COMPLIANCE, VERIFICATION & DPDP (ONB-04, ONB-08, FND-06, CMP-01)
// ============================================================================

export const bankAccountsAccountTypeEnum = pgEnum("bank_accounts_account_type", ["SAVINGS", "CURRENT", "NRE", "NRO"]);
export const bankAccountsPennyDropStatusEnum = pgEnum("bank_accounts_penny_drop_status", ["PENDING", "VERIFIED", "FAILED", "MISMATCH"]);
export const bankAccounts = pgTable("bank_accounts", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  investorId: integer("investor_id").notNull(),
  accountNumberEncrypted: varchar("account_number_encrypted", { length: 255 }).notNull(),
  accountNumberMasked: varchar("account_number_masked", { length: 32 }).notNull(),
  accountHash: varchar("account_hash", { length: 64 }), // keyed hash of IFSC + number, blocks duplicates
  ifscCode: varchar("ifsc_code", { length: 16 }).notNull(),
  bankName: varchar("bank_name", { length: 128 }).notNull(),
  accountType: bankAccountsAccountTypeEnum("account_type").default("SAVINGS").notNull(),
  pennyDropStatus: bankAccountsPennyDropStatusEnum("penny_drop_status").default("PENDING").notNull(),
  pennyDropNameMatchScore: numeric("penny_drop_name_match_score", { precision: 5, scale: 2 }),
  isPrimary: boolean("is_primary").default(true).notNull(),
  // When this account was registered with the exchange. Empty until then.
  exchangeSyncedAt: timestamp("exchange_synced_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [uniqueIndex("bank_accounts_investor_hash_uq").on(t.investorId, t.accountHash)]);

export const nominees = pgTable("nominees", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  investorId: integer("investor_id").notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  relationship: varchar("relationship", { length: 64 }).notNull(),
  dateOfBirth: date("date_of_birth", { mode: "string" }).notNull(),
  allocationPct: numeric("allocation_pct", { precision: 5, scale: 2 }).notNull(),
  isMinor: boolean("is_minor").default(false).notNull(),
  guardianName: varchar("guardian_name", { length: 255 }),
  guardianPanMasked: varchar("guardian_pan_masked", { length: 16 }),
  // The nominee's own PAN is optional. Kept encrypted; only the masked form is ever shown.
  panEncrypted: varchar("pan_encrypted", { length: 255 }),
  panMasked: varchar("pan_masked", { length: 16 }),
  optOutSigned: boolean("opt_out_signed").default(false).notNull(),
  removedAt: timestamp("removed_at", { withTimezone: true }), // replaced nominees are kept for the record
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("nominees_investor_idx").on(t.investorId)]);

export const riskProfilesTierEnum = pgEnum("risk_profiles_tier", ["CONSERVATIVE", "MODERATE", "MODERATELY_AGGRESSIVE", "AGGRESSIVE"]);
export const riskProfilesComposureEnum = pgEnum("risk_profiles_composure", ["PASSED", "NOT_PASSED", "UNTESTED"]);
export const riskProfiles = pgTable("risk_profiles", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  investorId: integer("investor_id").notNull(),
  capacityScore: integer("capacity_score").notNull(), // the CAPACITY section total: the loss the finances can bear
  toleranceScore: integer("tolerance_score").notNull(), // the TOLERANCE section total: the loss the investor can stomach
  score: integer("score").notNull(), // the lower of the two; decides the tier
  tier: riskProfilesTierEnum("tier").notNull(),
  // The COMPOSURE section, from version 2: what the investor has done, or would do, when prices fall.
  composureScore: integer("composure_score"),
  composure: riskProfilesComposureEnum("composure"), // PASSED, NOT_PASSED, or UNTESTED (no fall to judge by)
  sayDoGap: boolean("say_do_gap").default(false).notNull(), // stated tolerance well above past behaviour: tier lowered, talk first
  responsesJson: jsonb("responses_json").notNull(), // question code -> number of the chosen answer, from 1
  version: integer("version").default(1).notNull(), // of the questionnaire; its rules explain this profile
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(), // 12-month expiry (ONB-08)
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("risk_profiles_investor_idx").on(t.investorId)]); // every retake is kept; the newest counts

// The risk questionnaire and its rules, kept as data so the advisory team can change them without a
// release. Each change is a new version: copy the active one, edit the draft, check it, activate it.
// A version that has been active is never edited, because saved profiles are explained by it.
// npm run risk -- help
export const riskQuestionnairesStatusEnum = pgEnum("risk_questionnaires_status", ["DRAFT", "ACTIVE", "RETIRED"]);
export const riskQuestionnaires = pgTable("risk_questionnaires", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  version: integer("version").notNull(),
  status: riskQuestionnairesStatusEnum("status").default("DRAFT").notNull(),
  validMonths: integer("valid_months").notNull(), // how long a profile lasts before it must be retaken
  note: varchar("note", { length: 255 }), // what changed in this version
  // The low and high return cases of a goal proposal are the expected return minus and plus this. Null: no proposals.
  returnRangePct: numeric("return_range_pct", { precision: 4, scale: 2 }),
  approvedBy: varchar("approved_by", { length: 255 }),
  activatedAt: timestamp("activated_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [uniqueIndex("risk_questionnaires_version_idx").on(t.version)]);

export const riskQuestionsSectionEnum = pgEnum("risk_questions_section", ["CAPACITY", "TOLERANCE", "COMPOSURE"]);
export const riskQuestions = pgTable("risk_questions", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  version: integer("version").notNull(),
  code: varchar("code", { length: 32 }).notNull(), // the API's name for it, such as age
  // CAPACITY: the loss the finances can bear. TOLERANCE: the loss the investor can stomach.
  section: riskQuestionsSectionEnum("section").notNull(),
  position: integer("position").notNull(), // order within the section
  // COMPOSURE only: an answer below this many points means composure is not passed. Null: no minimum.
  passMinPoints: integer("pass_min_points"),
  textEn: varchar("text_en", { length: 500 }).notNull(),
  textHi: varchar("text_hi", { length: 500 }), // English is shown when a translation is missing
  textMr: varchar("text_mr", { length: 500 }),
}, (t) => [uniqueIndex("risk_questions_code_idx").on(t.version, t.code)]);

export const riskAnswerOptions = pgTable("risk_answer_options", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  questionId: integer("question_id").notNull(),
  number: integer("number").notNull(), // 1, 2, 3... in the order shown; the app sends this back
  points: integer("points").notNull(), // higher means the investor can take more risk; 0 in COMPOSURE means "nothing to judge by"
  textEn: varchar("text_en", { length: 255 }).notNull(),
  textHi: varchar("text_hi", { length: 255 }),
  textMr: varchar("text_mr", { length: 255 }),
}, (t) => [uniqueIndex("risk_answer_options_number_idx").on(t.questionId, t.number)]);

/** Which tier a section total falls in. The bands must cover every possible total, without overlap. */
export const riskTierBandsTierEnum = pgEnum("risk_tier_bands_tier", ["CONSERVATIVE", "MODERATE", "MODERATELY_AGGRESSIVE", "AGGRESSIVE"]);
export const riskTierBands = pgTable("risk_tier_bands", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  version: integer("version").notNull(),
  tier: riskTierBandsTierEnum("tier").notNull(),
  minScore: integer("min_score").notNull(),
  maxScore: integer("max_score").notNull(), // inclusive
}, (t) => [uniqueIndex("risk_tier_bands_tier_idx").on(t.version, t.tier)]);

/** The model portfolio for a tier and the years left to a goal. Each tier's rows run from 0 years with no gap, the last open-ended. */
export const riskModelPortfoliosTierEnum = pgEnum("risk_model_portfolios_tier", ["CONSERVATIVE", "MODERATE", "MODERATELY_AGGRESSIVE", "AGGRESSIVE"]);
export const riskModelPortfoliosPortfolioEnum = pgEnum("risk_model_portfolios_portfolio", ["SHORT_TERM_GOAL", "RETIREE", "GROWTH_LITE", "GROWTH"]);
export const riskModelPortfolios = pgTable("risk_model_portfolios", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  version: integer("version").notNull(),
  tier: riskModelPortfoliosTierEnum("tier").notNull(),
  fromYears: integer("from_years").notNull(),
  toYears: integer("to_years"), // exclusive; null for no upper limit
  portfolio: riskModelPortfoliosPortfolioEnum("portfolio").notNull(),
  // Used instead when the investor has not passed composure. Null: the same portfolio either way.
  withoutComposure: riskModelPortfoliosPortfolioEnum("without_composure"),
}, (t) => [uniqueIndex("risk_model_portfolios_band_idx").on(t.version, t.tier, t.fromYears)]);

/**
 * What a goal proposal is built from, kept as data like the rest of the version. Illustrative starting
 * points that the advisory and compliance leads confirm before activating the version.
 */
export const riskAssetReturns = pgTable("risk_asset_returns", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  version: integer("version").notNull(),
  assetClass: varchar("asset_class", { length: 20 }).notNull(), // Equity, Hybrid, Debt, Cash-like
  expectedReturnPct: numeric("expected_return_pct", { precision: 5, scale: 2 }).notNull(), // an assumption, never a promise
}, (t) => [uniqueIndex("risk_asset_returns_class_idx").on(t.version, t.assetClass)]);

/** The category mix of each model portfolio. A portfolio's weights add up to 100. */
export const riskPortfolioLines = pgTable("risk_portfolio_lines", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  version: integer("version").notNull(),
  portfolio: riskModelPortfoliosPortfolioEnum("portfolio").notNull(),
  position: integer("position").notNull(), // order within the portfolio
  category: varchar("category", { length: 60 }).notNull(), // SEBI category, such as Large Cap
  assetClass: varchar("asset_class", { length: 20 }).notNull(),
  weightPct: integer("weight_pct").notNull(),
  highRisk: boolean("high_risk").default(false).notNull(), // its schemes usually carry a High or Very High riskometer
  midSmall: boolean("mid_small").default(false).notNull(), // counts as mid or small cap
}, (t) => [uniqueIndex("risk_portfolio_lines_position_idx").on(t.version, t.portfolio, t.position)]);

/** The most of a portfolio that may sit in High or Very High risk categories, and in mid and small caps, by profile. */
export const riskRiskometerLimitsTierEnum = pgEnum("risk_riskometer_limits_tier", ["CONSERVATIVE", "MODERATE", "MODERATELY_AGGRESSIVE", "AGGRESSIVE"]);
export const riskRiskometerLimits = pgTable("risk_riskometer_limits", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  version: integer("version").notNull(),
  tier: riskRiskometerLimitsTierEnum("tier").notNull(),
  composurePassed: boolean("composure_passed").notNull(), // false covers composure not passed and untested
  highRiskPct: integer("high_risk_pct").notNull(),
  midSmallPct: integer("mid_small_pct").notNull(),
}, (t) => [uniqueIndex("risk_riskometer_limits_idx").on(t.version, t.tier, t.composurePassed)]);

export const dpdpConsentStore = pgTable("dpdp_consent_store", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  userId: integer("user_id").notNull(),
  purpose: varchar("purpose", { length: 128 }).notNull(), // e.g. "PORTFOLIO_ANALYSIS", "MARKETING"
  consentGiven: boolean("consent_given").notNull(),
  version: varchar("version", { length: 16 }).notNull(),
  ipAddress: varchar("ip_address", { length: 45 }),
  userAgent: text("user_agent"),
  withdrawnAt: timestamp("withdrawn_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

// ============================================================================
// 3. MASTER SCHEME & MARKET DATA (TXN-01, HLD-02)
// ============================================================================

export const amcsRtaTypeEnum = pgEnum("amcs_rta_type", ["CAMS", "KFINTECH"]);
export const amcs = pgTable("amcs", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  amcCode: varchar("amc_code", { length: 32 }).notNull().unique(),
  name: varchar("name", { length: 255 }).notNull(),
  rtaType: amcsRtaTypeEnum("rta_type"), // not in the AMFI file; filled by operations
  active: boolean("active").default(true).notNull(),
});

export const schemesCategoryEnum = pgEnum("schemes_category", ["EQUITY", "DEBT", "HYBRID", "SOLUTION", "OTHER"]);
export const schemesPlanTypeEnum = pgEnum("schemes_plan_type", ["REGULAR"]);
export const schemesOptionTypeEnum = pgEnum("schemes_option_type", ["GROWTH", "IDCW_PAYOUT", "IDCW_REINVESTMENT"]);
export const schemes = pgTable("schemes", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  amcId: integer("amc_id").notNull(),
  amfiCode: varchar("amfi_code", { length: 32 }).notNull().unique(),
  isin: varchar("isin", { length: 32 }),
  schemeName: varchar("scheme_name", { length: 255 }).notNull(),
  category: schemesCategoryEnum("category").notNull(),
  subCategory: varchar("sub_category", { length: 64 }).notNull(), // e.g. "Large Cap", "ELSS", "Liquid"
  planType: schemesPlanTypeEnum("plan_type").default("REGULAR").notNull(), // Distributor distributes Regular only
  optionType: schemesOptionTypeEnum("option_type").notNull(),
  // Not in the AMFI NAV file. Empty until a scheme data provider supplies them; never guess.
  riskometerLevel: integer("riskometer_level"), // 1 (Low) to 6 (Very High)
  minLumpsumAmount: numeric("min_lumpsum_amount", { precision: 12, scale: 2 }),
  minSipAmount: numeric("min_sip_amount", { precision: 12, scale: 2 }),
  expenseRatio: numeric("expense_ratio", { precision: 6, scale: 3 }),
  aumCrore: numeric("aum_crore", { precision: 14, scale: 2 }),
  benchmarkName: varchar("benchmark_name", { length: 255 }),
  benchmarkCode: varchar("benchmark_code", { length: 64 }),
  fundManager: varchar("fund_manager", { length: 255 }),
  inceptionDate: date("inception_date", { mode: "string" }),
  exitLoad: varchar("exit_load", { length: 500 }),
  investmentObjective: text("investment_objective"),
  detailsSource: varchar("details_source", { length: 64 }),
  detailsUpdatedAt: timestamp("details_updated_at", { withTimezone: true }),
  purchaseAllowed: boolean("purchase_allowed").default(true).notNull(),
  sipAllowed: boolean("sip_allowed").default(true).notNull(),
  cutoffTime: varchar("cutoff_time", { length: 8 }).default("14:00").notNull(), // "14:00" or "12:30"
  exitLoadJson: jsonb("exit_load_json"),
  active: boolean("active").default(true).notNull(),
});

export const navHistory = pgTable("nav_history", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  schemeId: integer("scheme_id").notNull(),
  navDate: timestamp("nav_date", { withTimezone: true }).notNull(),
  navValue: numeric("nav_value", { precision: 12, scale: 4 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

// ============================================================================
// 4. FOLIOS & HOLDINGS (HLD-01, HLD-03)
// ============================================================================

export const foliosHoldingModeEnum = pgEnum("folios_holding_mode", ["SINGLE", "JOINT", "ANYONE_SURVIVOR"]);
export const folios = pgTable("folios", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  folioNumber: varchar("folio_number", { length: 64 }).notNull(),
  amcId: integer("amc_id").notNull(),
  investorId: integer("investor_id").notNull(),
  partnerId: integer("partner_id"), // Null for Surgam Direct
  holdingMode: foliosHoldingModeEnum("holding_mode").default("SINGLE").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [uniqueIndex("folios_amc_number_uq").on(t.amcId, t.folioNumber), index("folios_investor_idx").on(t.investorId)]);

export const holdings = pgTable("holdings", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  folioId: integer("folio_id").notNull(),
  schemeId: integer("scheme_id").notNull(),
  investorId: integer("investor_id").notNull(),
  units: numeric("units", { precision: 18, scale: 4 }).default("0.0000").notNull(),
  currentValue: numeric("current_value", { precision: 14, scale: 2 }).default("0.00").notNull(),
  investedValue: numeric("invested_value", { precision: 14, scale: 2 }).default("0.00").notNull(),
  averageNav: numeric("average_nav", { precision: 12, scale: 4 }),
  xirr: numeric("xirr", { precision: 9, scale: 2 }),
  lastNav: numeric("last_nav", { precision: 12, scale: 4 }),
  lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [uniqueIndex("holdings_folio_scheme_uq").on(t.folioId, t.schemeId), index("holdings_investor_idx").on(t.investorId)]);

// ============================================================================
// 5. TRANSACTIONS & RECURRING PLANS (TXN-02, TXN-03, TXN-04)
// ============================================================================

export const mandatesMandateTypeEnum = pgEnum("mandates_mandate_type", ["UPI_AUTOPAY", "E_NACH"]);
export const mandatesStatusEnum = pgEnum("mandates_status", ["PENDING", "ACTIVE", "PAUSED", "REJECTED", "CANCELLED"]);
export const mandates = pgTable("mandates", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  investorId: integer("investor_id").notNull(),
  bankAccountId: integer("bank_account_id").notNull(),
  mandateType: mandatesMandateTypeEnum("mandate_type").notNull(),
  umrn: varchar("umrn", { length: 64 }), // NPCI Mandate identifier
  providerRef: varchar("provider_ref", { length: 128 }).unique(),
  authorisationUrl: varchar("authorisation_url", { length: 1024 }),
  maxAmount: numeric("max_amount", { precision: 12, scale: 2 }).notNull(),
  startDate: timestamp("start_date", { withTimezone: true }).notNull(),
  endDate: timestamp("end_date", { withTimezone: true }),
  status: mandatesStatusEnum("status").default("PENDING").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("mandates_investor_idx").on(t.investorId)]);

// What the investor confirms with one OTP: one or more funds bought, started or redeemed together.
// Each fund is a row in `orders` (exchanges accept one scheme per order).
export const orderBasketsModeEnum = pgEnum("order_baskets_mode", ["SIP", "LUMPSUM", "REDEMPTION"]);
export const orderBasketsStatusEnum = pgEnum("order_baskets_status", ["PENDING", "PROCESSING", "SUCCESSFUL", "FAILED"]);
export const orderBaskets = pgTable("order_baskets", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  reference: varchar("reference", { length: 32 }).notNull().unique(),
  investorId: integer("investor_id").notNull(),
  partnerId: integer("partner_id"),
  mode: orderBasketsModeEnum("mode").notNull(),
  goalId: integer("goal_id"),
  totalAmount: numeric("total_amount", { precision: 14, scale: 2 }), // empty for a redemption by units
  status: orderBasketsStatusEnum("status").default("PENDING").notNull(),
  firstDebitOn: date("first_debit_on", { mode: "string" }),
  expectedPayoutOn: date("expected_payout_on", { mode: "string" }),
  otpChallengeId: integer("otp_challenge_id").notNull().unique(), // one code confirms one order
  idempotencyKey: varchar("idempotency_key", { length: 128 }).notNull(),
  requestHash: varchar("request_hash", { length: 64 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().$onUpdate(() => new Date()).notNull(),
}, (t) => [
  uniqueIndex("order_baskets_idempotency_uq").on(t.investorId, t.idempotencyKey),
  index("order_baskets_investor_status_idx").on(t.investorId, t.status),
]);

export const ordersOrderTypeEnum = pgEnum("orders_order_type", ["PURCHASE", "SIP", "REDEMPTION", "SWITCH", "STP", "SWP", "CANCELLATION"]);
export const ordersApprovalStatusEnum = pgEnum("orders_approval_status", ["PENDING_APPROVAL", "APPROVED", "REJECTED", "EXPIRED"]);
export const ordersApprovalChannelEnum = pgEnum("orders_approval_channel", ["WHATSAPP_OTP", "SMS_OTP", "APP_BIOMETRIC"]);
export const ordersSuitabilityStatusEnum = pgEnum("orders_suitability_status", ["PASSED", "OVERRIDDEN_WITH_CONSENT", "BLOCKED", "NOT_ASSESSED"]);
export const ordersExchangeStatusEnum = pgEnum("orders_exchange_status", ["QUEUED", "SUBMITTED", "ACCEPTED", "REJECTED", "ALLOTTED", "FAILED"]);
export const orders = pgTable("orders", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  orderNumber: varchar("order_number", { length: 64 }).notNull().unique(),
  basketId: integer("basket_id"), // empty for orders created outside the app
  goalId: integer("goal_id"),
  exchangeRefId: varchar("exchange_ref_id", { length: 64 }),
  // Where the investor confirms this order with the fund house. Set while the exchange waits for it.
  authUrl: varchar("auth_url", { length: 512 }),
  investorId: integer("investor_id").notNull(),
  partnerId: integer("partner_id"),
  folioId: integer("folio_id"),
  schemeId: integer("scheme_id").notNull(),
  orderType: ordersOrderTypeEnum("order_type").notNull(),
  amount: numeric("amount", { precision: 14, scale: 2 }),
  units: numeric("units", { precision: 18, scale: 4 }),
  approvalStatus: ordersApprovalStatusEnum("approval_status").default("PENDING_APPROVAL").notNull(),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  approvalChannel: ordersApprovalChannelEnum("approval_channel"),
  suitabilityStatus: ordersSuitabilityStatusEnum("suitability_status").notNull(),
  exchangeStatus: ordersExchangeStatusEnum("exchange_status").default("QUEUED").notNull(),
  rejectionReason: text("rejection_reason"),
  allottedUnits: numeric("allotted_units", { precision: 18, scale: 4 }),
  allottedNav: numeric("allotted_nav", { precision: 12, scale: 4 }),
  allottedAmount: numeric("allotted_amount", { precision: 14, scale: 2 }),
  allottedOn: date("allotted_on", { mode: "string" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  index("orders_basket_idx").on(t.basketId),
  index("orders_investor_idx").on(t.investorId),
  index("orders_exchange_status_idx").on(t.exchangeStatus),
]);

export const recurringPlansPlanTypeEnum = pgEnum("recurring_plans_plan_type", ["SIP", "STP", "SWP"]);
export const recurringPlansFrequencyEnum = pgEnum("recurring_plans_frequency", ["MONTHLY", "QUARTERLY"]);
export const recurringPlansStatusEnum = pgEnum("recurring_plans_status", ["ACTIVE", "PAUSED", "STOPPED"]);
export const recurringPlans = pgTable("recurring_plans", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  planType: recurringPlansPlanTypeEnum("plan_type").notNull(),
  orderId: integer("order_id"), // the order that started this plan
  goalId: integer("goal_id"),
  investorId: integer("investor_id").notNull(),
  partnerId: integer("partner_id"),
  folioId: integer("folio_id"),
  schemeId: integer("scheme_id").notNull(),
  targetSchemeId: integer("target_scheme_id"), // For STP
  mandateId: integer("mandate_id"),
  frequency: recurringPlansFrequencyEnum("frequency").default("MONTHLY").notNull(),
  executionDay: integer("execution_day").notNull(), // Day of month (e.g. 15)
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  stepUpPct: numeric("step_up_pct", { precision: 5, scale: 2 }).default("0.00"),
  stepUpFrequencyMonths: integer("step_up_frequency_months").default(12),
  nextRunDate: timestamp("next_run_date", { withTimezone: true }).notNull(),
  startDate: date("start_date", { mode: "string" }),
  pausedUntil: date("paused_until", { mode: "string" }),
  stoppedAt: timestamp("stopped_at", { withTimezone: true }),
  stopReason: varchar("stop_reason", { length: 255 }),
  status: recurringPlansStatusEnum("status").default("ACTIVE").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("recurring_plans_investor_idx").on(t.investorId), index("recurring_plans_due_idx").on(t.status, t.nextRunDate)]);

export const sipInstalmentsStatusEnum = pgEnum("sip_instalments_status", ["DUE", "PAID", "SUBMITTED", "ALLOTTED", "FAILED", "SKIPPED"]);
export const sipInstalments = pgTable("sip_instalments", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  planId: integer("plan_id").notNull(),
  investorId: integer("investor_id").notNull(),
  orderNumber: varchar("order_number", { length: 64 }).notNull().unique(),
  instalmentNo: integer("instalment_no").notNull(),
  dueOn: date("due_on", { mode: "string" }).notNull(),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  status: sipInstalmentsStatusEnum("status").default("DUE").notNull(),
  exchangeRefId: varchar("exchange_ref_id", { length: 64 }),
  failureReason: varchar("failure_reason", { length: 500 }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  uniqueIndex("sip_instalments_plan_due_uq").on(t.planId, t.dueOn), // a day's run can repeat safely
  index("sip_instalments_status_idx").on(t.status),
]);

// Belongs to one lump-sum basket or one SIP instalment.
export const paymentsMethodEnum = pgEnum("payments_method", ["UPI", "NET_BANKING", "MANDATE"]);
export const paymentsStatusEnum = pgEnum("payments_status", ["PENDING", "SUCCESS", "FAILED"]);
export const payments = pgTable("payments", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  reference: varchar("reference", { length: 64 }).notNull().unique(),
  investorId: integer("investor_id").notNull(),
  basketId: integer("basket_id").unique(),
  sipInstalmentId: integer("sip_instalment_id").unique(),
  bankAccountId: integer("bank_account_id").notNull(),
  mandateId: integer("mandate_id"),
  method: paymentsMethodEnum("method").notNull(),
  amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
  status: paymentsStatusEnum("status").default("PENDING").notNull(),
  providerRef: varchar("provider_ref", { length: 128 }).unique(),
  paymentUrl: varchar("payment_url", { length: 1024 }),
  failureReason: varchar("failure_reason", { length: 500 }),
  paidAt: timestamp("paid_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("payments_status_idx").on(t.status)]);

// Units confirmed by the exchange or registrar. The only source for holdings. Never updated or deleted.
export const transactionsTypeEnum = pgEnum("transactions_type", ["PURCHASE", "SIP", "REDEMPTION", "SWITCH_IN", "SWITCH_OUT"]);
export const transactions = pgTable("transactions", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  investorId: integer("investor_id").notNull(),
  folioId: integer("folio_id").notNull(),
  schemeId: integer("scheme_id").notNull(),
  orderId: integer("order_id"),
  sipInstalmentId: integer("sip_instalment_id"),
  goalId: integer("goal_id"),
  type: transactionsTypeEnum("type").notNull(),
  tradeDate: date("trade_date", { mode: "string" }).notNull(),
  amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
  units: numeric("units", { precision: 18, scale: 4 }).notNull(),
  nav: numeric("nav", { precision: 12, scale: 4 }).notNull(),
  source: varchar("source", { length: 32 }).notNull(),
  sourceRef: varchar("source_ref", { length: 128 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  uniqueIndex("transactions_source_uq").on(t.source, t.sourceRef),
  index("transactions_investor_date_idx").on(t.investorId, t.tradeDate),
]);

// Investor goals used by Explore > Goal planning (mirrors the API's Goal type).
export const investmentGoals = pgTable("investment_goals", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  investorId: integer("investor_id").notNull(),
  name: varchar("name", { length: 60 }).notNull(),
  kind: varchar("kind", { length: 40 }).notNull(),
  targetToday: numeric("target_today", { precision: 14, scale: 2 }).notNull(),
  years: integer("years").notNull(),
  inflationPct: numeric("inflation_pct", { precision: 5, scale: 2 }).notNull(),
  returnPct: numeric("return_pct", { precision: 5, scale: 2 }).notNull(),
  targetYear: integer("target_year"),
  targetAmount: numeric("target_amount", { precision: 14, scale: 2 }), // inflation-adjusted
  requiredMonthlySip: numeric("required_monthly_sip", { precision: 12, scale: 2 }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("investment_goals_investor_idx").on(t.investorId)]);

// The funds an advisor has chosen for a goal. Current lines (validTo empty) add up to 100.
export const goalPlanLines = pgTable("goal_plan_lines", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  goalId: integer("goal_id").notNull(),
  schemeId: integer("scheme_id").notNull(),
  sharePct: numeric("share_pct", { precision: 5, scale: 2 }).notNull(),
  setByUserId: integer("set_by_user_id"),
  validTo: timestamp("valid_to", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("goal_plan_lines_goal_idx").on(t.goalId)]);

// The investor's agreed mix. Drives the rebalance banner.
export const targetAllocations = pgTable("target_allocations", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  investorId: integer("investor_id").notNull(),
  assetClass: varchar("asset_class", { length: 32 }).notNull(),
  targetPct: numeric("target_pct", { precision: 5, scale: 2 }).notNull(),
  setByUserId: integer("set_by_user_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [uniqueIndex("target_allocations_investor_class_uq").on(t.investorId, t.assetClass)]);

// ============================================================================
// 6. SURVEILLANCE, COMPLIANCE & BROKERAGE (CMP-01..07, PAY-01..06)
// ============================================================================

export const complianceAlertsAlertTypeEnum = pgEnum("compliance_alerts_alert_type", ["RISK_MISMATCH", "CHURN_SWITCH_UNDER_12M", "REDEMPTION_POST_BANK_CHANGE", "AML_HIGH_VALUE", "PARTNER_REGISTRATION_LAPSE", "CHANNEL_CONFLICT_ATTEMPT"]);
export const complianceAlertsSeverityEnum = pgEnum("compliance_alerts_severity", ["LOW", "MEDIUM", "HIGH", "CRITICAL"]);
export const complianceAlertsStatusEnum = pgEnum("compliance_alerts_status", ["OPEN", "INVESTIGATING", "RESOLVED", "REPORTED_TO_PO"]);
export const complianceAlerts = pgTable("compliance_alerts", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  alertType: complianceAlertsAlertTypeEnum("alert_type").notNull(),
  severity: complianceAlertsSeverityEnum("severity").notNull(),
  investorId: integer("investor_id"),
  partnerId: integer("partner_id"),
  orderId: integer("order_id"),
  detailsJson: jsonb("details_json").notNull(),
  reviewedByUserId: integer("reviewed_by_user_id"),
  resolutionNote: text("resolution_note"),
  status: complianceAlertsStatusEnum("status").default("OPEN").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const partnerPayoutStatementsStatusEnum = pgEnum("partner_payout_statements_status", ["CALCULATED", "DISPUTED", "CHECKED", "DISBURSED"]);
export const partnerPayoutStatements = pgTable("partner_payout_statements", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  partnerId: integer("partner_id").notNull(),
  periodMonth: varchar("period_month", { length: 7 }).notNull(), // YYYY-MM
  grossBrokerage: numeric("gross_brokerage", { precision: 14, scale: 2 }).notNull(),
  partnerSharePct: numeric("partner_share_pct", { precision: 5, scale: 2 }).notNull(),
  calculatedPayout: numeric("calculated_payout", { precision: 14, scale: 2 }).notNull(),
  platformFeeDeduction: numeric("platform_fee_deduction", { precision: 10, scale: 2 }).default("0.00"),
  tdsDeducted: numeric("tds_deducted", { precision: 10, scale: 2 }).notNull(),
  gstAmount: numeric("gst_amount", { precision: 10, scale: 2 }).default("0.00"),
  clawbackAdjustments: numeric("clawback_adjustments", { precision: 10, scale: 2 }).default("0.00"),
  netDisbursed: numeric("net_disbursed", { precision: 14, scale: 2 }).notNull(),
  disbursementBankRef: varchar("disbursement_bank_ref", { length: 64 }),
  status: partnerPayoutStatementsStatusEnum("status").default("CALCULATED").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const immutableAuditLogs = pgTable("immutable_audit_logs", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  actorUserId: integer("actor_user_id").notNull(),
  actorRole: varchar("actor_role", { length: 32 }).notNull(),
  action: varchar("action", { length: 64 }).notNull(), // "VIEW", "ORDER_INITIATED", "CONSENT_RECORDED", "OVERRIDE"
  entityName: varchar("entity_name", { length: 64 }).notNull(),
  entityId: varchar("entity_id", { length: 64 }).notNull(),
  ipAddress: varchar("ip_address", { length: 45 }),
  userAgent: text("user_agent"),
  stateHash: varchar("state_hash", { length: 128 }).notNull(), // SHA-256 state signature
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

// ============================================================================
// 7. MOBILE APP: SIGN-IN, KYC, FUND EXTRAS, SUPPORT
// ============================================================================

export const userCredentials = pgTable("user_credentials", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  userId: integer("user_id").notNull().unique(),
  username: varchar("username", { length: 40 }).notNull().unique(), // stored in lower case
  passwordHash: varchar("password_hash", { length: 255 }).notNull(),
  passwordChangedAt: timestamp("password_changed_at", { withTimezone: true }).defaultNow().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const userSessions = pgTable("user_sessions", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  publicId: varchar("public_id", { length: 36 }).notNull().unique(),
  userId: integer("user_id").notNull(),
  ipAddress: varchar("ip_address", { length: 45 }),
  userAgent: varchar("user_agent", { length: 255 }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  revokedReason: varchar("revoked_reason", { length: 32 }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("user_sessions_user_idx").on(t.userId)]);

// Each refresh token works once. Using one twice revokes the session.
export const refreshTokens = pgTable("refresh_tokens", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  sessionId: integer("session_id").notNull(),
  tokenHash: varchar("token_hash", { length: 64 }).notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("refresh_tokens_session_idx").on(t.sessionId)]);

export const otpChallengesPurposeEnum = pgEnum("otp_challenges_purpose", ["REGISTRATION", "LOGIN", "PASSWORD_RESET", "ORDER"]);
export const otpChallenges = pgTable("otp_challenges", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  publicId: varchar("public_id", { length: 36 }).notNull().unique(),
  purpose: otpChallengesPurposeEnum("purpose").notNull(),
  userId: integer("user_id"), // empty for a registration, and for a reset asked for an unknown account
  otpHash: varchar("otp_hash", { length: 64 }).notNull(),
  maskedDestination: varchar("masked_destination", { length: 32 }).notNull(),
  payloadEncrypted: text("payload_encrypted"), // registration details, until the mobile is verified
  contextHash: varchar("context_hash", { length: 64 }), // the exact order this code confirms
  attempts: integer("attempts").default(0).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  consumedAt: timestamp("consumed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("otp_challenges_user_idx").on(t.userId, t.purpose), index("otp_challenges_expiry_idx").on(t.expiresAt)]);

// Fixed-window request counters shared by all API instances.
export const rateLimits = pgTable("rate_limits", {
  bucket: varchar("bucket", { length: 128 }).primaryKey(),
  hits: integer("hits").default(0).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}, (t) => [index("rate_limits_expiry_idx").on(t.expiresAt)]);

export const jobLocks = pgTable("job_locks", {
  name: varchar("name", { length: 64 }).primaryKey(),
  lockedUntil: timestamp("locked_until", { withTimezone: true }).notNull(),
});

// One member sees another's portfolio only while that person's row is GRANTED.
export const familyGroupMembersAccessStatusEnum = pgEnum("family_group_members_access_status", ["INVITED", "GRANTED", "REVOKED"]);
export const familyGroupMembers = pgTable("family_group_members", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  familyGroupId: integer("family_group_id").notNull(),
  investorId: integer("investor_id").notNull(),
  displayName: varchar("display_name", { length: 100 }).notNull(),
  relationship: varchar("relationship", { length: 64 }),
  accessStatus: familyGroupMembersAccessStatusEnum("access_status").default("INVITED").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [uniqueIndex("family_group_members_uq").on(t.familyGroupId, t.investorId), index("family_group_members_investor_idx").on(t.investorId)]);

export const kycApplicationsStatusEnum = pgEnum("kyc_applications_status", ["NOT_STARTED", "OTP_SENT", "SELFIE_REQUIRED", "READY_TO_SUBMIT", "UNDER_REVIEW", "COMPLETED", "REJECTED"]);
export const kycApplications = pgTable("kyc_applications", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  reference: varchar("reference", { length: 32 }).notNull().unique(),
  userId: integer("user_id").notNull().unique(),
  status: kycApplicationsStatusEnum("status").default("NOT_STARTED").notNull(),
  panEncrypted: varchar("pan_encrypted", { length: 255 }),
  panMasked: varchar("pan_masked", { length: 16 }),
  panHash: varchar("pan_hash", { length: 64 }),
  aadhaarLast4: varchar("aadhaar_last4", { length: 4 }), // the full number is never stored
  otpSentTo: varchar("otp_sent_to", { length: 32 }),
  otpAttempts: integer("otp_attempts").default(0).notNull(),
  providerRef: varchar("provider_ref", { length: 128 }).unique(),
  detailsEncrypted: text("details_encrypted"), // name, date of birth, gender, address, source
  selfieKey: varchar("selfie_key", { length: 128 }),
  selfieSha256: varchar("selfie_sha256", { length: 64 }),
  faceMatchScore: numeric("face_match_score", { precision: 5, scale: 2 }),
  rejectionReason: varchar("rejection_reason", { length: 500 }),
  submittedAt: timestamp("submitted_at", { withTimezone: true }),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().$onUpdate(() => new Date()).notNull(),
}, (t) => [index("kyc_applications_status_idx").on(t.status)]);

export const kycStatusHistory = pgTable("kyc_status_history", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  applicationId: integer("application_id").notNull(),
  fromStatus: varchar("from_status", { length: 32 }),
  toStatus: varchar("to_status", { length: 32 }).notNull(),
  reason: varchar("reason", { length: 500 }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("kyc_status_history_application_idx").on(t.applicationId)]);

export const watchlistItems = pgTable("watchlist_items", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  userId: integer("user_id").notNull(),
  schemeId: integer("scheme_id").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [uniqueIndex("watchlist_items_user_scheme_uq").on(t.userId, t.schemeId)]);

// Returns worked out from NAV history, so fund lists never wait for the history service.
export const schemeReturns = pgTable("scheme_returns", {
  amfiCode: varchar("amfi_code", { length: 32 }).primaryKey(),
  navDate: date("nav_date", { mode: "string" }), // empty when no history was found
  metricsJson: jsonb("metrics_json").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
});

// Feeds Featured funds and the advisor note. An empty partnerId means the whole firm.
export const schemeRecommendations = pgTable("scheme_recommendations", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  schemeId: integer("scheme_id").notNull(),
  partnerId: integer("partner_id"),
  note: varchar("note", { length: 500 }),
  isCorePick: boolean("is_core_pick").default(false).notNull(),
  sortOrder: integer("sort_order").default(0).notNull(),
  validTo: date("valid_to", { mode: "string" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("scheme_recommendations_scheme_idx").on(t.schemeId)]);

// One quarterly fund review. Approving it makes its shelf the only funds that may be recommended.
export const shelfReviewsStatusEnum = pgEnum("shelf_reviews_status", ["DRAFT", "APPROVED"]);
export const shelfReviews = pgTable("shelf_reviews", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  sourceName: varchar("source_name", { length: 255 }).notNull(), // the file the numbers came from
  status: shelfReviewsStatusEnum("status").default("DRAFT").notNull(),
  approvedBy: varchar("approved_by", { length: 255 }), // a name: staff have no sign-in yet
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  validTo: date("valid_to", { mode: "string" }),
  rulesVersion: integer("rules_version"), // the fund scoring rules it was scored under; empty means 1
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

// The fund scoring rules, kept as data so the advisory team can change them without a release: the
// settings, the score weights, the filters, the categories scored and their benchmarks, and the funds
// that stand in for index values. Each change is a new version: copy the one in use, edit the draft,
// check it, activate it. A version that has been in use is never edited, because drafts and shelves
// scored under it are explained by it. npm run shelf -- rules help
export const fundScoringVersionsStatusEnum = pgEnum("fund_scoring_versions_status", ["DRAFT", "ACTIVE", "RETIRED"]);
export const fundScoringVersions = pgTable("fund_scoring_versions", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  version: integer("version").notNull(),
  status: fundScoringVersionsStatusEnum("status").default("DRAFT").notNull(),
  minCoverage: integer("min_coverage").notNull(), // % of the weight that needs real numbers before a score is given
  shelfSize: integer("shelf_size").notNull(), // funds per category on the shelf, at most
  minShelfScore: integer("min_shelf_score"), // a fund under it stays off the shelf; empty for no minimum
  cheapestTerPct: integer("cheapest_ter_pct"), // a fund's TER must be among the cheapest this % of its category; empty for no filter
  shelfValidMonths: integer("shelf_valid_months").notNull(), // how long a signed-off shelf lasts
  factsMaxAgeDays: integer("facts_max_age_days").notNull(), // older numbers from fund_facts are not used
  riskFreeAmfiCode: varchar("risk_free_amfi_code", { length: 32 }).notNull(), // the fund whose returns stand for the risk-free rate
  note: varchar("note", { length: 255 }), // what changed in this version
  approvedBy: varchar("approved_by", { length: 255 }),
  activatedAt: timestamp("activated_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [uniqueIndex("fund_scoring_versions_version_idx").on(t.version)]);

/** What makes up a score. The weights of each model add up to 100. */
export const fundScoringFactorsModelEnum = pgEnum("fund_scoring_factors_model", ["EQUITY", "DEBT"]);
export const fundScoringFactors = pgTable("fund_scoring_factors", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  version: integer("version").notNull(),
  model: fundScoringFactorsModelEnum("model").notNull(),
  measure: varchar("measure", { length: 32 }).notNull(), // such as sortino; see MEASURES in server/api/fundScore.ts
  weight: integer("weight").notNull(),
  lowerIsBetter: boolean("lower_is_better").default(false).notNull(),
}, (t) => [uniqueIndex("fund_scoring_factors_measure_idx").on(t.version, t.model, t.measure)]);

/** Minimums a fund must meet to go on the shelf. A fund without the number fails too. */
export const fundScoringFiltersModelEnum = pgEnum("fund_scoring_filters_model", ["EQUITY", "DEBT"]);
export const fundScoringFilters = pgTable("fund_scoring_filters", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  version: integer("version").notNull(),
  model: fundScoringFiltersModelEnum("model").notNull(),
  measure: varchar("measure", { length: 32 }).notNull(), // trackRecord in years, aum in crore, managerTenure in years
  minValue: numeric("min_value", { precision: 12, scale: 2 }).notNull(),
}, (t) => [uniqueIndex("fund_scoring_filters_measure_idx").on(t.version, t.model, t.measure)]);

/** The SEBI categories that are scored. A category not listed (hybrid, index, sectoral) is not scored. */
export const fundScoringCategoriesModelEnum = pgEnum("fund_scoring_categories_model", ["EQUITY", "DEBT"]);
export const fundScoringCategories = pgTable("fund_scoring_categories", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  version: integer("version").notNull(),
  category: varchar("category", { length: 64 }).notNull(), // AMFI's name; old and new names of a category count as one
  model: fundScoringCategoriesModelEnum("model").notNull(),
  benchmarkJson: jsonb("benchmark_json"), // equity: index code -> share, adding up to 1, such as {"NIFTY_100_TRI": 1}
}, (t) => [uniqueIndex("fund_scoring_categories_category_idx").on(t.version, t.category)]);

/** The index fund whose returns stand in for an index while benchmark_index_values has no values for it. */
export const fundScoringIndices = pgTable("fund_scoring_indices", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  version: integer("version").notNull(),
  code: varchar("code", { length: 32 }).notNull(), // as in benchmark_index_values, such as NIFTY_100_TRI
  standInAmfiCode: varchar("stand_in_amfi_code", { length: 32 }).notNull(), // a Direct plan that tracks the index
  standInName: varchar("stand_in_name", { length: 255 }).notNull(),
}, (t) => [uniqueIndex("fund_scoring_indices_code_idx").on(t.version, t.code)]);

// Every fund in a review, also those that failed, so a decision can be explained later.
export const fundScoresModelEnum = pgEnum("fund_scores_model", ["EQUITY", "DEBT"]);
export const fundScores = pgTable("fund_scores", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  reviewId: integer("review_id").notNull(),
  amfiCode: varchar("amfi_code", { length: 32 }),
  fundName: varchar("fund_name", { length: 255 }).notNull(),
  category: varchar("category", { length: 64 }).notNull(),
  model: fundScoresModelEnum("model").notNull(),
  measuresJson: jsonb("measures_json").notNull(),
  percentilesJson: jsonb("percentiles_json").notNull(), // 100 is the best in the category
  failuresJson: jsonb("failures_json").notNull(),
  score: numeric("score", { precision: 5, scale: 2 }), // 0 to 100; empty when a factor is missing
  categoryRank: integer("category_rank"), // among the funds that pass every filter
  onShelf: boolean("on_shelf").default(false).notNull(),
}, (t) => [index("fund_scores_review_idx").on(t.reviewId)]);

// What no free source publishes: manager tenure, portfolio and style. Loaded from a sheet for now; a
// data provider can fill the same table.
export const fundFacts = pgTable("fund_facts", {
  amfiCode: varchar("amfi_code", { length: 32 }).primaryKey(),
  factsJson: jsonb("facts_json").notNull(),
  sourceName: varchar("source_name", { length: 255 }).notNull(),
  asOf: date("as_of", { mode: "string" }).notNull(),
});

// Feeds "Advisor service share" on the fund page.
export const schemeCommissionRates = pgTable("scheme_commission_rates", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  schemeId: integer("scheme_id").notNull(),
  trailPct: numeric("trail_pct", { precision: 6, scale: 3 }).notNull(),
  effectiveFrom: date("effective_from", { mode: "string" }).notNull(),
  effectiveTo: date("effective_to", { mode: "string" }),
}, (t) => [index("scheme_commission_rates_scheme_idx").on(t.schemeId)]);

export const benchmarkIndexValues = pgTable("benchmark_index_values", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  benchmarkCode: varchar("benchmark_code", { length: 64 }).notNull(),
  valueOn: date("value_on", { mode: "string" }).notNull(),
  closeValue: numeric("close_value", { precision: 14, scale: 4 }).notNull(),
}, (t) => [uniqueIndex("benchmark_index_values_uq").on(t.benchmarkCode, t.valueOn)]);

// Articles, legal pages and Sakhi's approved answers. A published row replaces the built-in text.
export const contentItemsItemTypeEnum = pgEnum("content_items_item_type", ["ARTICLE", "PAGE", "ASSISTANT_TOPIC"]);
export const contentItemsLanguageEnum = pgEnum("content_items_language", ["en", "hi", "mr"]);
export const contentItems = pgTable("content_items", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  itemType: contentItemsItemTypeEnum("item_type").notNull(),
  slug: varchar("slug", { length: 80 }).notNull(),
  language: contentItemsLanguageEnum("language").default("en").notNull(),
  version: integer("version").default(1).notNull(),
  title: varchar("title", { length: 255 }).notNull(),
  summary: varchar("summary", { length: 500 }),
  iconKey: varchar("icon_key", { length: 64 }),
  bodyJson: jsonb("body_json").notNull(),
  publishedAt: timestamp("published_at", { withTimezone: true }), // empty while a draft
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [uniqueIndex("content_items_uq").on(t.itemType, t.slug, t.language, t.version)]);

export const supportConversationsStatusEnum = pgEnum("support_conversations_status", ["OPEN", "CLOSED"]);
export const supportConversations = pgTable("support_conversations", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  userId: integer("user_id").notNull().unique(),
  partnerId: integer("partner_id"),
  status: supportConversationsStatusEnum("status").default("OPEN").notNull(),
  lastMessageAt: timestamp("last_message_at", { withTimezone: true }).defaultNow().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const supportMessagesSenderTypeEnum = pgEnum("support_messages_sender_type", ["INVESTOR", "ADVISOR"]);
export const supportMessages = pgTable("support_messages", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  conversationId: integer("conversation_id").notNull(),
  senderType: supportMessagesSenderTypeEnum("sender_type").notNull(),
  senderUserId: integer("sender_user_id"),
  body: text("body").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("support_messages_conversation_idx").on(t.conversationId)]);

export const callbackRequestsStatusEnum = pgEnum("callback_requests_status", ["REQUESTED", "ASSIGNED", "DONE", "CANCELLED"]);
export const callbackRequests = pgTable("callback_requests", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  reference: varchar("reference", { length: 32 }).notNull().unique(),
  userId: integer("user_id"), // empty when signed out
  mobile: varchar("mobile", { length: 15 }).notNull(),
  topic: varchar("topic", { length: 120 }).notNull(),
  slot: varchar("slot", { length: 120 }).notNull(), // as the investor saw it, e.g. "today, 4-6 PM"
  status: callbackRequestsStatusEnum("status").default("REQUESTED").notNull(),
  assignedToUserId: integer("assigned_to_user_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("callback_requests_status_idx").on(t.status)]);

// Every verified provider callback, stored before it is processed. A repeat is processed once.
export const providerEvents = pgTable("provider_events", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  provider: varchar("provider", { length: 32 }).notNull(),
  externalEventId: varchar("external_event_id", { length: 128 }).notNull(),
  eventType: varchar("event_type", { length: 64 }).notNull(),
  payloadEncrypted: text("payload_encrypted").notNull(),
  processedAt: timestamp("processed_at", { withTimezone: true }),
  error: varchar("error", { length: 500 }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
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

