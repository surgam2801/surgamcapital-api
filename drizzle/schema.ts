// The database's tables, as the API uses them. The tables themselves are defined in the surgamcapital-db
// repository (postgres/): this file creates nothing. It only says which table and column each name in the
// code stands for. To add or change a column, change surgamcapital-db first and then this file;
// tests/api/databaseMatch.test.ts and the server's start-up check fail when the two differ.
import { sql, type SQL } from "drizzle-orm";
import { bigint, boolean, date, inet, integer, jsonb, numeric, pgTable, smallint, text, time, varchar, type AnyPgColumn } from "drizzle-orm/pg-core";
import { assetClassCode, audit, crore, id, lineStatus, maskedAccount, maskedPan, paymentStatus, ref, relationCode, riskLevel, ts } from "./columns";

const day = (name: string) => date(name, { mode: "string" });
const money = (name: string) => numeric(name, { precision: 18, scale: 2 });
const units = (name: string) => numeric(name, { precision: 18, scale: 4 });
const nav = (name: string) => numeric(name, { precision: 18, scale: 6 });
const pct = (name: string) => numeric(name, { precision: 8, scale: 5 });
/** A percentage the API only ever uses as a whole number. */
const wholePct = (name: string) => numeric(name, { precision: 8, scale: 5, mode: "number" });

/** Compares text without looking at upper and lower case, as the database's unique indexes on usr do. */
export const sameText = (column: AnyPgColumn, value: string): SQL => sql`lower(${column}) = ${value.toLowerCase()}`;

// ============================================================================
// 1. Users, partners, investors
// ============================================================================

export const users = pgTable("usr", {
  id: id("usr_id"),
  username: varchar("usr_nm", { length: 50 }).notNull(), // unique in any case; see sameText
  email: varchar("email_addr", { length: 254 }).notNull(), // unique in any case
  mobile: varchar("mob_num", { length: 16 }).notNull(),
  status: varchar("sts_cd", { length: 30, enum: ["PENDING_VERIFICATION", "ACTIVE", "LOCKED", "DISABLED"] }).default("PENDING_VERIFICATION").notNull(),
  role: varchar("role_cd", { length: 20, enum: ["INVESTOR", "ADVISOR", "OPERATIONS", "ADMIN"] }).default("INVESTOR").notNull(),
  openId: varchar("open_id", { length: 64 }),
  name: varchar("full_nm", { length: 255 }),
  lastSignedIn: ts("last_lgn_ts"),
  ...audit(),
});

export const userCredentials = pgTable("usr_cred", {
  id: id("usr_cred_id"),
  userId: ref("usr_id").notNull(),
  passwordHash: varchar("pwd_hash", { length: 255 }).notNull(),
  passwordChangedAt: ts("pwd_chg_ts").defaultNow().notNull(),
  ...audit(),
});

export const userSessions = pgTable("usr_sess", {
  id: id("usr_sess_id"),
  publicId: varchar("pub_id", { length: 36 }),
  userId: ref("usr_id").notNull(),
  ipAddress: inet("ip_addr"),
  userAgent: varchar("usr_agnt_txt", { length: 500 }),
  expiresAt: ts("expr_ts").notNull(),
  revokedAt: ts("rvk_ts"),
  revokedReason: varchar("rvk_rsn_cd", { length: 32 }),
  ...audit(),
});

// Each refresh token works once. Using one twice revokes the session.
export const refreshTokens = pgTable("rfrsh_tkn", {
  id: id("rfrsh_tkn_id"),
  sessionId: ref("sess_id").notNull(),
  tokenHash: varchar("tkn_hash", { length: 128 }).notNull(),
  expiresAt: ts("expr_ts").notNull(),
  usedAt: ts("used_ts"),
  ...audit(),
});

export const otpChallenges = pgTable("otp_chlng", {
  id: id("otp_chlng_id"),
  publicId: varchar("pub_id", { length: 36 }).notNull(),
  purpose: varchar("prps_cd", { length: 20, enum: ["REGISTRATION", "LOGIN", "PASSWORD_RESET", "ORDER"] }).notNull(),
  userId: ref("usr_id"), // empty for a registration, and for a reset asked for an unknown account
  otpHash: varchar("otp_hash", { length: 64 }).notNull(),
  maskedDestination: varchar("msk_dest_txt", { length: 32 }).notNull(),
  payloadEncrypted: text("pyld_encr_txt"), // registration details, until the mobile is verified
  contextHash: varchar("cntxt_hash", { length: 64 }), // the exact order this code confirms
  attempts: integer("attmpt_cnt").default(0).notNull(),
  expiresAt: ts("expr_ts").notNull(),
  consumedAt: ts("cnsm_ts"),
  ...audit(),
});

export const partnerProfiles = pgTable("prtnr_prfl", {
  id: id("prtnr_prfl_id"),
  userId: ref("usr_id"),
  partnerCode: varchar("prtnr_cd", { length: 32 }), // e.g. PTR_MUM_042
  businessName: varchar("dspl_nm", { length: 200 }).notNull(),
  arn: varchar("arn_num", { length: 20 }).notNull(),
  arnExpiryDate: day("arn_expr_dt"),
  euin: varchar("euin_num", { length: 20 }),
  nismNumber: varchar("nism_num", { length: 64 }),
  nismExpiryDate: day("nism_expr_dt"),
  phone: varchar("phn_num", { length: 16 }), // shown to clients as the advisor's contact number
  modelType: varchar("mdl_typ_cd", { length: 20, enum: ["MODEL_A", "MODEL_B"] }), // A: revenue share, B: platform fee
  revenueSharePct: pct("rvnu_shr_pct"),
  platformFeeMonthly: money("mo_pltfm_fee_amt"),
  foundingPartner: boolean("fndng_prtnr_ind").default(false).notNull(),
  status: varchar("sts_cd", { length: 20, enum: ["ACTIVE", "SUSPENDED", "INACTIVE"] }).default("ACTIVE").notNull(),
  complianceApprovedAt: ts("cmplnc_apprv_ts"),
  ...audit(),
});

export const investorProfiles = pgTable("ivstr_prfl", {
  id: id("ivstr_prfl_id"),
  userId: ref("usr_id").notNull(),
  fullName: varchar("full_nm", { length: 200 }), // the name KYC verified
  channelTag: varchar("chnl_tag_cd", { length: 64 }), // SURGAM_DIRECT or a partner code
  partnerId: ref("prtnr_id"),
  // A keyed hash, so one PAN cannot open two accounts. The PAN itself is on the KYC application, encrypted.
  panHash: varchar("pan_hash", { length: 64 }),
  kraStatus: varchar("kra_sts_cd", { length: 20, enum: ["VALIDATED", "REGISTERED", "ON_HOLD", "REJECTED", "NOT_CHECKED"] }).default("NOT_CHECKED").notNull(),
  dateOfBirth: day("brth_dt"),
  gender: varchar("gndr_cd", { length: 20 }),
  taxStatus: varchar("tax_sts_cd", { length: 40 }),
  pepFlag: boolean("pep_ind").default(false).notNull(), // politically exposed person
  vulnerableFlag: boolean("vuln_ind").default(false).notNull(), // over 60, or declared distress
  nextReviewOn: day("nxt_rvw_dt"),
  language: varchar("lang_cd", { length: 5, enum: ["en", "hi", "mr"] }).default("en").notNull(),
  theme: varchar("theme_cd", { length: 10, enum: ["light", "dark", "rose"] }).default("light").notNull(),
  ...audit(),
});

// What an exchange needs to know about the investor beyond KYC. Values are neutral codes; the exchange layer translates them.
export const investorExchangeProfiles = pgTable("ivstr_exch_prfl", {
  id: id("ivstr_exch_prfl_id"),
  investorId: ref("ivstr_id").notNull(),
  occupation: varchar("ocptn_cd", { length: 20, enum: ["BUSINESS", "SERVICE", "PROFESSIONAL", "AGRICULTURE", "RETIRED", "HOUSEWIFE", "STUDENT", "OTHER"] }).notNull(),
  incomeSlab: varchar("incm_slab_cd", { length: 20, enum: ["BELOW_1_LAKH", "1_TO_5_LAKH", "5_TO_10_LAKH", "10_TO_25_LAKH", "25_LAKH_TO_1_CRORE", "ABOVE_1_CRORE"] }).notNull(),
  sourceOfWealth: varchar("wlth_src_cd", { length: 20, enum: ["SALARY", "BUSINESS_INCOME", "GIFT", "ANCESTRAL_PROPERTY", "RENTAL_INCOME", "PRIZE_MONEY", "ROYALTY", "OTHER"] }).notNull(),
  pepStatus: varchar("pep_sts_cd", { length: 10, enum: ["NO", "YES", "RELATIVE"] }).default("NO").notNull(),
  birthPlace: varchar("brth_plc_nm", { length: 40 }).notNull(),
  birthCountry: varchar("brth_ctry_cd", { length: 2 }).default("IN").notNull(), // ISO code
  taxResidencyCountry: varchar("tax_rsdnc_ctry_cd", { length: 2 }).default("IN").notNull(),
  addressLine1: varchar("addr_line_1_txt", { length: 40 }).notNull(),
  addressLine2: varchar("addr_line_2_txt", { length: 40 }),
  addressLine3: varchar("addr_line_3_txt", { length: 40 }),
  city: varchar("city_nm", { length: 35 }).notNull(),
  stateCode: varchar("st_cd", { length: 2 }).notNull(), // exchange state codes, e.g. MA
  pincode: varchar("pstl_cd", { length: 6 }).notNull(),
  country: varchar("ctry_cd", { length: 2 }).default("IN").notNull(),
  ckycNumber: varchar("ckyc_num", { length: 14 }),
  fatcaConfirmedAt: ts("fatca_cnfrm_ts").notNull(),
  ...audit(),
});

export const familyGroups = pgTable("fmly_grp", {
  id: id("fmly_grp_id"),
  primaryInvestorId: ref("prm_ivstr_id").notNull(),
  groupName: varchar("fmly_grp_nm", { length: 120 }).notNull(),
  ...audit(),
});

// One member sees another's portfolio only while that person's row is GRANTED.
export const familyGroupMembers = pgTable("fmly_grp_mbr", {
  id: id("fmly_grp_mbr_id"),
  familyGroupId: ref("fmly_grp_id").notNull(),
  investorId: ref("ivstr_id").notNull(),
  displayName: varchar("dspl_nm", { length: 120 }).notNull(),
  relationship: relationCode("rltn_cd").notNull(),
  accessStatus: varchar("accs_sts_cd", { length: 20, enum: ["INVITED", "GRANTED", "REVOKED"] }).default("INVITED").notNull(),
  ...audit(),
});

// ============================================================================
// 2. KYC, bank accounts, nominees, risk
// ============================================================================

export const kycApplications = pgTable("onbrd_appl", {
  id: id("onbrd_appl_id"),
  reference: varchar("appl_ref_num", { length: 40 }).notNull(),
  userId: ref("usr_id").notNull(), // a user may have several; the newest counts
  stage: varchar("sts_cd", { length: 40, enum: ["DRAFT", "SUBMITTED", "APPROVED", "REJECTED"] }).default("DRAFT").notNull(), // follows `status`
  status: varchar("kyc_sts_cd", { length: 30, enum: ["NOT_STARTED", "OTP_SENT", "SELFIE_REQUIRED", "READY_TO_SUBMIT", "UNDER_REVIEW", "COMPLETED", "REJECTED"] }).default("NOT_STARTED").notNull(),
  panEncrypted: text("pan_encr_txt"),
  panMasked: maskedPan("pan_last_4_num"),
  panHash: varchar("pan_hash", { length: 64 }),
  aadhaarLast4: varchar("adhr_last_4_num", { length: 4 }), // the full number is never stored
  otpSentTo: varchar("otp_sent_to_txt", { length: 32 }),
  otpAttempts: integer("otp_attmpt_cnt").default(0).notNull(),
  providerRef: varchar("prvdr_sess_ref_num", { length: 200 }),
  detailsEncrypted: text("dtl_encr_txt"), // name, date of birth, gender, address, source
  rejectionReason: varchar("rej_rsn_txt", { length: 500 }),
  submittedAt: ts("sbmt_ts"),
  decidedAt: ts("dcd_ts"),
  ...audit(),
});

export const kycDocuments = pgTable("kyc_doc", {
  id: id("kyc_doc_id"),
  applicationId: ref("appl_id").notNull(),
  type: varchar("doc_typ_cd", { length: 30, enum: ["SELFIE"] }).notNull(),
  fileKey: varchar("strg_key_txt", { length: 500 }).notNull(),
  sha256: varchar("sha256_hash", { length: 64 }).notNull(),
  matchScore: pct("mtch_scr"),
  ...audit(),
});

export const kycStatusHistory = pgTable("onbrd_sts_hist", {
  id: id("onbrd_sts_hist_id"),
  applicationId: ref("appl_id").notNull(),
  fromStatus: varchar("from_sts_cd", { length: 40 }),
  toStatus: varchar("to_sts_cd", { length: 40 }).notNull(),
  reason: varchar("rmrk_txt", { length: 500 }),
  ...audit(),
});

export const dpdpConsentStore = pgTable("cnsnt_rec", {
  id: id("cnsnt_rec_id"),
  userId: ref("usr_id").notNull(),
  purpose: varchar("prps_cd", { length: 80 }).notNull(), // e.g. KYC_VERIFICATION
  version: varchar("txt_ver_cd", { length: 40 }).notNull(),
  consentGiven: boolean("gvn_ind").notNull(),
  givenAt: ts("gvn_ts"), // required when consent was given
  withdrawnAt: ts("wthdr_ts"),
  ipAddress: inet("ip_addr"),
  userAgent: text("usr_agnt_txt"),
  ...audit(),
});

export const bankAccounts = pgTable("bnk_acct", {
  id: id("bnk_acct_id"),
  investorId: ref("ivstr_id").notNull(),
  accountNumberEncrypted: text("acct_num_encr_txt").notNull(),
  accountNumberMasked: maskedAccount("acct_last_4_num").notNull(),
  accountHash: varchar("acct_hash", { length: 64 }), // keyed hash of IFSC and number, blocks duplicates
  ifscCode: varchar("ifsc_cd", { length: 11 }).notNull(),
  bankName: varchar("bnk_nm", { length: 200 }),
  accountType: varchar("acct_typ_cd", { length: 20, enum: ["SAVINGS", "CURRENT", "NRE", "NRO"] }).notNull(),
  pennyDropStatus: varchar("vrfy_sts_cd", { length: 20, enum: ["PENDING", "VERIFIED", "FAILED"] }).default("PENDING").notNull(),
  pennyDropNameMatchScore: pct("nm_mtch_scr"), // low when the account is in another name
  isPrimary: boolean("prm_ind").default(false).notNull(), // one per investor
  exchangeSyncedAt: ts("exch_sync_ts"), // when this account was registered with the exchange
  ...audit(),
});

/** Nominees, or one row with optOut for an investor who chose to have none. Rows here are for all of the investor's folios. */
export const nominees = pgTable("nmne", {
  id: id("nmne_id"),
  investorId: ref("ivstr_id").notNull(),
  folioId: ref("folio_id"), // set for a nomination on one folio, which the app does not offer
  position: smallint("nmne_seq_num"), // 1 to 3
  name: varchar("full_nm", { length: 200 }),
  relationship: relationCode("rltn_cd"),
  dateOfBirth: day("brth_dt"),
  allocationPct: pct("shr_pct"),
  isMinor: boolean("minor_ind").default(false).notNull(),
  guardianName: varchar("grdn_nm", { length: 200 }),
  guardianPanMasked: maskedPan("grdn_pan_last_4_num"),
  // The nominee's own PAN is optional. Kept encrypted; only the masked form is ever shown.
  idDocumentType: varchar("id_doc_typ_cd", { length: 20, enum: ["PAN", "AADHAAR", "DRIVING_LICENCE", "PASSPORT"] }),
  panEncrypted: text("id_doc_num_encr_txt"),
  panMasked: maskedPan("pan_last_4_num"),
  optOut: boolean("opt_out_ind").default(false).notNull(),
  removedAt: ts("rmv_ts"), // replaced nominees are kept for the record
  ...audit(),
});

const TIERS = ["CONSERVATIVE", "MODERATE", "MODERATELY_AGGRESSIVE", "AGGRESSIVE"] as const;
const PORTFOLIOS = ["SHORT_TERM_GOAL", "RETIREE", "GROWTH_LITE", "GROWTH"] as const;
const VERSION_STATES = ["DRAFT", "ACTIVE", "RETIRED"] as const;

// Every retake is kept; the newest counts.
export const riskProfiles = pgTable("risk_prfl", {
  id: id("risk_prfl_id"),
  investorId: ref("ivstr_id").notNull(),
  capacityScore: integer("cpcty_scr").notNull(), // the CAPACITY section total: the loss the finances can bear
  toleranceScore: integer("tlrnc_scr").notNull(), // the TOLERANCE section total: the loss the investor can stomach
  score: integer("risk_scr").notNull(), // the lower of the two; decides the tier
  tier: varchar("tier_cd", { length: 30, enum: TIERS }).notNull(),
  // The COMPOSURE section, from version 2: what the investor has done, or would do, when prices fall.
  composureScore: integer("cmpsr_scr"),
  composure: varchar("cmpsr_cd", { length: 20, enum: ["PASSED", "NOT_PASSED", "UNTESTED"] }), // UNTESTED: no fall to judge by
  sayDoGap: boolean("say_do_gap_ind").default(false).notNull(), // stated tolerance well above past behaviour: tier lowered, talk first
  responsesJson: jsonb("resp_json").notNull(), // question code -> number of the chosen answer, from 1
  version: integer("ver_num").default(1).notNull(), // of the questionnaire; its rules explain this profile
  expiresAt: ts("expr_ts").notNull(), // 12-month expiry (ONB-08)
  ...audit(),
});

// The risk questionnaire and its rules, kept as data so the advisory team can change them without a
// release. Each change is a new version: copy the active one, edit the draft, check it, activate it.
// A version that has been active is never edited, because saved profiles are explained by it.
// npm run risk -- help
export const riskQuestionnaires = pgTable("risk_qstnr", {
  id: id("risk_qstnr_id"),
  version: integer("ver_num").notNull(),
  status: varchar("sts_cd", { length: 20, enum: VERSION_STATES }).default("DRAFT").notNull(),
  validMonths: integer("vld_mo_cnt").notNull(), // how long a profile lasts before it must be retaken
  note: varchar("note_txt", { length: 255 }), // what changed in this version
  // The low and high return cases of a goal proposal are the expected return minus and plus this. Null: no proposals.
  returnRangePct: pct("rtn_rng_pct"),
  approvedBy: varchar("apprv_by_nm", { length: 255 }),
  activatedAt: ts("actv_ts"),
  ...audit(),
});

export const riskQuestions = pgTable("risk_qstn", {
  id: id("risk_qstn_id"),
  version: integer("ver_num").notNull(),
  code: varchar("qstn_cd", { length: 32 }).notNull(), // the API's name for it, such as age
  section: varchar("sect_cd", { length: 20, enum: ["CAPACITY", "TOLERANCE", "COMPOSURE"] }).notNull(),
  position: integer("pos_num").notNull(), // order within the section
  // COMPOSURE only: an answer below this many points means composure is not passed. Null: no minimum.
  passMinPoints: integer("pass_min_pnt_cnt"),
  textEn: varchar("en_txt", { length: 500 }).notNull(),
  textHi: varchar("hi_txt", { length: 500 }), // English is shown when a translation is missing
  textMr: varchar("mr_txt", { length: 500 }),
  ...audit(),
});

export const riskAnswerOptions = pgTable("risk_ans_optn", {
  id: id("risk_ans_optn_id"),
  questionId: ref("qstn_id").notNull(),
  number: integer("optn_num").notNull(), // 1, 2, 3... in the order shown; the app sends this back
  points: integer("pnt_cnt").notNull(), // higher means the investor can take more risk; 0 in COMPOSURE means "nothing to judge by"
  textEn: varchar("en_txt", { length: 255 }).notNull(),
  textHi: varchar("hi_txt", { length: 255 }),
  textMr: varchar("mr_txt", { length: 255 }),
  ...audit(),
});

/** Which tier a section total falls in. The bands must cover every possible total, without overlap. */
export const riskTierBands = pgTable("risk_tier_band", {
  id: id("risk_tier_band_id"),
  version: integer("ver_num").notNull(),
  tier: varchar("tier_cd", { length: 30, enum: TIERS }).notNull(),
  minScore: integer("min_scr").notNull(),
  maxScore: integer("max_scr").notNull(), // inclusive
  ...audit(),
});

/** The model portfolio for a tier and the years left to a goal. Each tier's rows run from 0 years with no gap, the last open-ended. */
export const riskModelPortfolios = pgTable("risk_mdl_ptfl", {
  id: id("risk_mdl_ptfl_id"),
  version: integer("ver_num").notNull(),
  tier: varchar("tier_cd", { length: 30, enum: TIERS }).notNull(),
  fromYears: integer("from_yr_cnt").notNull(),
  toYears: integer("to_yr_cnt"), // exclusive; null for no upper limit
  portfolio: varchar("ptfl_cd", { length: 20, enum: PORTFOLIOS }).notNull(),
  // Used instead when the investor has not passed composure. Null: the same portfolio either way.
  withoutComposure: varchar("wthout_cmpsr_ptfl_cd", { length: 20, enum: PORTFOLIOS }),
  ...audit(),
});

/**
 * What a goal proposal is built from, kept as data like the rest of the version. Illustrative starting
 * points that the advisory and compliance leads confirm before activating the version.
 */
export const riskAssetReturns = pgTable("risk_asst_rtn", {
  id: id("risk_asst_rtn_id"),
  version: integer("ver_num").notNull(),
  assetClass: assetClassCode("asst_cls_cd").notNull(), // Equity, Hybrid, Debt, Cash-like
  expectedReturnPct: pct("expct_rtn_pct").notNull(), // an assumption, never a promise
  ...audit(),
});

/** The category mix of each model portfolio. A portfolio's weights add up to 100. */
export const riskPortfolioLines = pgTable("risk_ptfl_line", {
  id: id("risk_ptfl_line_id"),
  version: integer("ver_num").notNull(),
  portfolio: varchar("ptfl_cd", { length: 20, enum: PORTFOLIOS }).notNull(),
  position: integer("pos_num").notNull(), // order within the portfolio
  category: varchar("ctgry_nm", { length: 60 }).notNull(), // SEBI category, such as Large Cap
  assetClass: assetClassCode("asst_cls_cd").notNull(),
  weightPct: wholePct("wght_pct").notNull(),
  highRisk: boolean("high_risk_ind").default(false).notNull(), // its schemes usually carry a High or Very High riskometer
  midSmall: boolean("mid_sml_ind").default(false).notNull(), // counts as mid or small cap
  ...audit(),
});

/** The most of a portfolio that may sit in High or Very High risk categories, and in mid and small caps, by profile. */
export const riskRiskometerLimits = pgTable("risk_rskmtr_lmt", {
  id: id("risk_rskmtr_lmt_id"),
  version: integer("ver_num").notNull(),
  tier: varchar("tier_cd", { length: 30, enum: TIERS }).notNull(),
  composurePassed: boolean("cmpsr_pass_ind").notNull(), // false covers composure not passed and untested
  highRiskPct: wholePct("high_risk_pct").notNull(),
  midSmallPct: wholePct("mid_sml_pct").notNull(),
  ...audit(),
});

// ============================================================================
// 3. Funds
// ============================================================================

export const amcs = pgTable("amc_mstr", {
  id: id("amc_mstr_id"),
  amcCode: varchar("amc_cd", { length: 50 }).notNull(),
  name: varchar("amc_nm", { length: 200 }).notNull(),
  rtaType: varchar("rta_cd", { length: 20, enum: ["CAMS", "KFINTECH"] }), // not in the AMFI file; filled by operations
  active: boolean("actv_ind").default(true).notNull(),
  ...audit(),
});

export const schemeCategories = pgTable("schm_ctgry_mstr", {
  id: id("schm_ctgry_mstr_id"),
  code: varchar("ctgry_cd", { length: 80 }).notNull(), // asset class and name, e.g. EQUITY_LARGE_CAP_FUND
  name: varchar("ctgry_nm", { length: 200 }).notNull(),
  assetClass: varchar("asst_cls_cd", { length: 30 }).default("UNKNOWN").notNull(), // EQUITY, DEBT, HYBRID, SOLUTION or OTHER
  ...audit(),
});

export const schemes = pgTable("mtl_fnd_schm", {
  id: id("mtl_fnd_schm_id"),
  amcId: ref("amc_id").notNull(),
  categoryId: ref("ctgry_id"),
  amfiCode: varchar("amfi_cd", { length: 20 }).notNull(),
  isin: varchar("grwth_isin_cd", { length: 12 }),
  schemeName: varchar("schm_nm", { length: 300 }).notNull(),
  subCategory: varchar("sctgry_nm", { length: 100 }), // e.g. Large Cap Fund, ELSS, Liquid Fund
  planType: varchar("plan_typ_cd", { length: 20, enum: ["DIRECT", "REGULAR"] }),
  optionType: varchar("optn_typ_cd", { length: 20, enum: ["GROWTH", "IDCW"] }),
  // Not in the AMFI NAV file. Empty until a scheme data provider supplies them; never guess.
  riskometerLevel: riskLevel("risk_lvl_cd"), // 1 (Low) to 6 (Very High)
  minLumpsumAmount: money("min_lmpsm_amt"),
  minSipAmount: money("min_sip_amt"),
  expenseRatio: pct("expn_ratio_pct"),
  aumCrore: crore("aum_amt"),
  fundManager: varchar("fnd_mgr_nm", { length: 200 }),
  inceptionDate: day("lnch_dt"),
  exitLoad: varchar("exit_load_txt", { length: 500 }),
  investmentObjective: text("invst_obj_txt"),
  detailsSource: varchar("dtl_src_cd", { length: 64 }),
  detailsUpdatedAt: ts("dtl_updt_ts"),
  purchaseAllowed: boolean("prch_alwd_ind").default(false).notNull(),
  sipAllowed: boolean("sip_alwd_ind").default(false).notNull(),
  cutoffTime: time("ctoff_tm"),
  exitLoadJson: jsonb("exit_load_json"),
  active: boolean("actv_ind").default(true).notNull(),
  ...audit(),
});

export const schemeBenchmarks = pgTable("schm_bmrk", {
  id: id("schm_bmrk_id"),
  schemeId: ref("schm_id").notNull(),
  name: varchar("bmrk_nm", { length: 200 }).notNull(),
  code: varchar("bmrk_cd", { length: 50 }), // as in bmrk_idx_val
  ...audit(),
});

export const navHistory = pgTable("schm_nav_hist", {
  id: id("schm_nav_hist_id"),
  schemeId: ref("schm_id").notNull(),
  navDate: day("nav_dt").notNull(),
  navValue: nav("nav_amt").notNull(),
  ...audit(),
});

// Returns worked out from NAV history, so fund lists never wait for the history service.
export const schemeReturns = pgTable("schm_perf_snpsht", {
  id: id("schm_perf_snpsht_id"),
  schemeId: ref("schm_id").notNull(),
  navDate: day("as_of_dt").notNull(),
  metricsJson: jsonb("metr_json"), // empty when no history was found up to navDate
  return1M: pct("rtn_1_mo_pct"),
  return3M: pct("rtn_3_mo_pct"),
  return6M: pct("rtn_6_mo_pct"),
  return1Y: pct("rtn_1_yr_pct"),
  return3Y: pct("rtn_3_yr_pct"),
  return5Y: pct("rtn_5_yr_pct"),
  return10Y: pct("rtn_10_yr_pct"),
  returnSinceInception: pct("rtn_since_incpt_pct"),
  ...audit(),
});

// Feeds Featured funds and the advisor note. An empty partnerId means the whole firm.
export const schemeRecommendations = pgTable("schm_rcmnd", {
  id: id("schm_rcmnd_id"),
  schemeId: ref("schm_id").notNull(),
  partnerId: ref("prtnr_id"),
  note: text("note_txt"),
  isCorePick: boolean("core_pick_ind").default(false).notNull(),
  sortOrder: integer("sort_seq_num").default(0).notNull(),
  validFrom: day("vld_from_dt").notNull(),
  validTo: day("vld_to_dt"),
  ...audit(),
});

// Feeds "Advisor service share" on the fund page.
export const schemeCommissionRates = pgTable("schm_comm_rt", {
  id: id("schm_comm_rt_id"),
  schemeId: ref("schm_id").notNull(),
  trailPct: pct("trl_pct").notNull(),
  effectiveFrom: day("eff_from_dt").notNull(),
  effectiveTo: day("eff_to_dt"),
  ...audit(),
});

export const benchmarkIndexValues = pgTable("bmrk_idx_val", {
  id: id("bmrk_idx_val_id"),
  benchmarkCode: varchar("bmrk_cd", { length: 50 }).notNull(),
  valueOn: day("val_dt").notNull(),
  closeValue: nav("close_val").notNull(),
  ...audit(),
});

export const watchlistItems = pgTable("ivstr_schm_wtchlst", {
  id: id("ivstr_schm_wtchlst_id"),
  userId: ref("usr_id").notNull(),
  schemeId: ref("schm_id").notNull(),
  ...audit(),
});

// One quarterly fund review. Approving it makes its shelf the only funds that may be recommended.
export const shelfReviews = pgTable("shlf_rvw", {
  id: id("shlf_rvw_id"),
  sourceName: varchar("src_nm", { length: 255 }).notNull(), // the file the numbers came from
  status: varchar("sts_cd", { length: 20, enum: ["DRAFT", "APPROVED"] }).default("DRAFT").notNull(),
  approvedBy: varchar("apprv_by_nm", { length: 255 }), // a name: staff have no sign-in yet
  approvedAt: ts("apprv_ts"),
  validTo: day("vld_to_dt"),
  rulesVersion: integer("rule_ver_num"), // the fund scoring rules it was scored under; empty means 1
  ...audit(),
});

const SCORE_MODELS = ["EQUITY", "DEBT"] as const;

// The fund scoring rules, kept as data so the advisory team can change them without a release: the
// settings, the score weights, the filters, the categories scored and their benchmarks, and the funds
// that stand in for index values. Each change is a new version: copy the one in use, edit the draft,
// check it, activate it. A version that has been in use is never edited, because drafts and shelves
// scored under it are explained by it. npm run shelf -- rules help
export const fundScoringVersions = pgTable("fnd_scr_ver", {
  id: id("fnd_scr_ver_id"),
  version: integer("ver_num").notNull(),
  status: varchar("sts_cd", { length: 20, enum: VERSION_STATES }).default("DRAFT").notNull(),
  minCoverage: wholePct("min_cvrg_pct").notNull(), // % of the weight that needs real numbers before a score is given
  shelfSize: integer("shlf_size_cnt").notNull(), // funds per category on the shelf, at most
  minShelfScore: integer("min_shlf_scr"), // a fund under it stays off the shelf; empty for no minimum
  cheapestTerPct: wholePct("chpst_ter_pct"), // a fund's TER must be among the cheapest this % of its category; empty for no filter
  shelfValidMonths: integer("shlf_vld_mo_cnt").notNull(), // how long a signed-off shelf lasts
  factsMaxAgeDays: integer("fact_max_age_dy_cnt").notNull(), // older numbers from fundFacts are not used
  riskFreeAmfiCode: varchar("risk_free_amfi_cd", { length: 32 }).notNull(), // the fund whose returns stand for the risk-free rate
  note: varchar("note_txt", { length: 255 }), // what changed in this version
  approvedBy: varchar("apprv_by_nm", { length: 255 }),
  activatedAt: ts("actv_ts"),
  ...audit(),
});

/** What makes up a score. The weights of each model add up to 100. */
export const fundScoringFactors = pgTable("fnd_scr_fctr", {
  id: id("fnd_scr_fctr_id"),
  version: integer("ver_num").notNull(),
  model: varchar("mdl_cd", { length: 20, enum: SCORE_MODELS }).notNull(),
  measure: varchar("msr_cd", { length: 32 }).notNull(), // such as sortino; see MEASURES in server/api/fundScore.ts
  weight: wholePct("wght_pct").notNull(),
  lowerIsBetter: boolean("low_is_bttr_ind").default(false).notNull(),
  ...audit(),
});

/** Minimums a fund must meet to go on the shelf. A fund without the number fails too. */
export const fundScoringFilters = pgTable("fnd_scr_fltr", {
  id: id("fnd_scr_fltr_id"),
  version: integer("ver_num").notNull(),
  model: varchar("mdl_cd", { length: 20, enum: SCORE_MODELS }).notNull(),
  measure: varchar("msr_cd", { length: 32 }).notNull(), // trackRecord in years, aum in crore, managerTenure in years
  minValue: numeric("min_val", { precision: 18, scale: 2 }).notNull(),
  ...audit(),
});

/** The SEBI categories that are scored. A category not listed (hybrid, index, sectoral) is not scored. */
export const fundScoringCategories = pgTable("fnd_scr_ctgry", {
  id: id("fnd_scr_ctgry_id"),
  version: integer("ver_num").notNull(),
  category: varchar("ctgry_nm", { length: 64 }).notNull(), // AMFI's name; old and new names of a category count as one
  model: varchar("mdl_cd", { length: 20, enum: SCORE_MODELS }).notNull(),
  benchmarkJson: jsonb("bmrk_json"), // equity: index code -> share, adding up to 1, such as {"NIFTY_100_TRI": 1}
  ...audit(),
});

/** The index fund whose returns stand in for an index while benchmarkIndexValues has no values for it. */
export const fundScoringIndices = pgTable("fnd_scr_idx", {
  id: id("fnd_scr_idx_id"),
  version: integer("ver_num").notNull(),
  code: varchar("bmrk_cd", { length: 32 }).notNull(), // as in benchmarkIndexValues, such as NIFTY_100_TRI
  standInAmfiCode: varchar("stnd_in_amfi_cd", { length: 32 }).notNull(), // a Direct plan that tracks the index
  standInName: varchar("stnd_in_fnd_nm", { length: 255 }).notNull(),
  ...audit(),
});

// Every fund in a review, also those that failed, so a decision can be explained later.
export const fundScores = pgTable("fnd_scr", {
  id: id("fnd_scr_id"),
  reviewId: ref("rvw_id").notNull(),
  amfiCode: varchar("amfi_cd", { length: 32 }),
  fundName: varchar("fnd_nm", { length: 255 }).notNull(),
  category: varchar("ctgry_nm", { length: 64 }).notNull(),
  model: varchar("mdl_cd", { length: 20, enum: SCORE_MODELS }).notNull(),
  measuresJson: jsonb("msr_json").notNull(),
  percentilesJson: jsonb("pctl_json").notNull(), // 100 is the best in the category
  failuresJson: jsonb("fail_json").notNull(),
  score: numeric("tot_scr", { precision: 5, scale: 2 }), // 0 to 100; empty when a factor is missing
  categoryRank: integer("ctgry_rank_num"), // among the funds that pass every filter
  onShelf: boolean("on_shlf_ind").default(false).notNull(),
  ...audit(),
});

// What no free source publishes: manager tenure, portfolio and style. Loaded from a sheet for now; a
// data provider can fill the same table.
export const fundFacts = pgTable("fnd_fact", {
  id: id("fnd_fact_id"),
  amfiCode: varchar("amfi_cd", { length: 32 }).notNull(),
  factsJson: jsonb("fact_json").notNull(),
  sourceName: varchar("src_nm", { length: 255 }).notNull(),
  asOf: day("as_of_dt").notNull(),
  ...audit(),
});

// ============================================================================
// 4. Goals, orders, SIPs, holdings
// ============================================================================

export const investmentGoals = pgTable("goal", {
  id: id("goal_id"),
  investorId: ref("ivstr_id").notNull(),
  name: varchar("goal_nm", { length: 120 }).notNull(),
  kind: varchar("goal_typ_cd", { length: 40 }),
  targetToday: money("curr_amt"), // what the goal would cost today
  years: integer("yr_cnt"),
  inflationPct: pct("infl_pct"),
  returnPct: pct("rtn_pct"),
  targetYear: smallint("tgt_yr").notNull(),
  targetAmount: money("tgt_amt").notNull(), // inflation-adjusted
  requiredMonthlySip: money("reqd_mo_sip_amt"),
  status: varchar("sts_cd", { length: 20, enum: ["ACTIVE", "ACHIEVED", "CLOSED"] }).default("ACTIVE").notNull(), // CLOSED: the investor removed it
  ...audit(),
});

// The funds an advisor has chosen for a goal. Current lines (validTo empty) add up to 100.
export const goalPlanLines = pgTable("goal_plan_line", {
  id: id("goal_plan_line_id"),
  goalId: ref("goal_id").notNull(),
  schemeId: ref("schm_id").notNull(),
  sharePct: pct("shr_pct").notNull(),
  setByUserId: ref("set_by_usr_id"),
  validFrom: day("vld_from_dt").notNull(),
  validTo: day("vld_to_dt"),
  ...audit(),
});

// The investor's agreed mix. Drives the rebalance banner.
export const targetAllocations = pgTable("tgt_alloc", {
  id: id("tgt_alloc_id"),
  investorId: ref("ivstr_id").notNull(),
  assetClass: assetClassCode("asst_cls_cd").notNull(),
  targetPct: pct("tgt_pct").notNull(),
  setByUserId: ref("set_by_usr_id"),
  ...audit(),
});

export const mandates = pgTable("mndt", {
  id: id("mndt_id"),
  investorId: ref("ivstr_id").notNull(),
  bankAccountId: ref("bnk_acct_id").notNull(),
  mandateType: varchar("mndt_typ_cd", { length: 20, enum: ["UPI_AUTOPAY", "ENACH"] }).notNull(),
  umrn: varchar("umrn_num", { length: 40 }), // NPCI's number for the mandate
  providerRef: varchar("prvdr_ref_num", { length: 200 }),
  authorisationUrl: varchar("auth_url_txt", { length: 1024 }),
  maxAmount: money("max_amt").notNull(),
  startDate: day("vld_from_dt"),
  endDate: day("vld_to_dt"),
  status: varchar("sts_cd", { length: 20, enum: ["PENDING", "ACTIVE", "PAUSED", "REJECTED", "CANCELLED", "EXPIRED"] }).default("PENDING").notNull(),
  ...audit(),
});

// What the investor confirms with one OTP: one or more funds bought, started or redeemed together.
// Each fund is a row in `orders` (exchanges accept one scheme per order).
export const orderBaskets = pgTable("ord", {
  id: id("ord_id"),
  reference: varchar("ref_num", { length: 40 }).notNull(),
  investorId: ref("ivstr_id").notNull(),
  partnerId: ref("prtnr_id"),
  euin: varchar("euin_num", { length: 10 }),
  euinDeclared: boolean("euin_decl_ind").notNull(), // false: placed without an EUIN
  mode: varchar("ord_typ_cd", { length: 20, enum: ["SIP", "LUMPSUM", "REDEMPTION"] }).notNull(),
  goalId: ref("goal_id"),
  totalAmount: money("tot_amt"), // empty for a redemption by units
  status: varchar("sts_cd", { length: 20, enum: ["PENDING", "PROCESSING", "SUCCESSFUL", "FAILED"] }).default("PENDING").notNull(),
  otpVerifiedAt: ts("otp_vrfy_ts"),
  firstDebitOn: day("frst_dbt_dt"),
  expectedPayoutOn: day("expct_pyout_dt"),
  otpChallengeId: ref("otp_chlng_id"), // one code confirms one order
  idempotencyKey: varchar("idmpt_key_txt", { length: 100 }).notNull(), // unique per investor
  requestHash: varchar("rqst_hash", { length: 64 }),
  ...audit(),
});

// One fund of an order. The investor, the partner, the goal and the kind of order are on the basket.
export const orders = pgTable("ord_line", {
  id: id("ord_line_id"),
  orderNumber: varchar("ord_line_ref_num", { length: 64 }),
  basketId: ref("ord_id").notNull(),
  exchangeRefId: varchar("exch_ord_id", { length: 100 }),
  // Where the investor confirms this order with the fund house. Set while the exchange waits for it.
  authUrl: varchar("auth_url_txt", { length: 512 }),
  folioId: ref("folio_id"),
  schemeId: ref("schm_id").notNull(),
  amount: money("ord_line_amt"),
  units: units("unt_qty"),
  redeemAll: boolean("rdm_all_ind").default(false).notNull(),
  approvalStatus: varchar("apprv_sts_cd", { length: 20, enum: ["PENDING_APPROVAL", "APPROVED", "REJECTED", "EXPIRED"] }),
  approvedAt: ts("apprv_ts"),
  approvalChannel: varchar("apprv_chnl_cd", { length: 20, enum: ["WHATSAPP_OTP", "SMS_OTP", "APP_BIOMETRIC"] }),
  suitabilityStatus: varchar("suit_sts_cd", { length: 30, enum: ["PASSED", "OVERRIDDEN_WITH_CONSENT", "BLOCKED", "NOT_ASSESSED"] }),
  // SUBMITTED with an exchangeRefId means the exchange accepted it.
  exchangeStatus: lineStatus("sts_cd").default("QUEUED").notNull(),
  rejectionReason: varchar("rej_rsn_txt", { length: 500 }),
  allottedUnits: units("allot_unt_qty"),
  allottedNav: nav("allot_nav_amt"),
  allottedAmount: money("allot_amt"),
  allottedOn: day("allot_dt"),
  ...audit(),
});

export const recurringPlans = pgTable("sip_plan", {
  id: id("sip_plan_id"),
  planType: varchar("plan_typ_cd", { length: 10, enum: ["SIP", "STP", "SWP"] }).default("SIP").notNull(),
  orderId: ref("ord_line_id").notNull(), // the order that started this plan
  goalId: ref("goal_id"),
  investorId: ref("ivstr_id").notNull(),
  partnerId: ref("prtnr_id"),
  folioId: ref("folio_id"),
  schemeId: ref("schm_id").notNull(),
  targetSchemeId: ref("tgt_schm_id"), // for STP
  mandateId: ref("mndt_id").notNull(),
  frequency: varchar("freq_cd", { length: 20, enum: ["MONTHLY", "QUARTERLY"] }).default("MONTHLY").notNull(),
  executionDay: smallint("sip_dy_num").notNull(), // day of the month, 1 to 28
  amount: money("sip_amt").notNull(),
  // Both empty when the instalment never rises.
  stepUpPct: pct("step_up_pct"),
  stepUpFrequency: varchar("step_up_freq_cd", { length: 20, enum: ["QUARTERLY", "HALF_YEARLY", "YEARLY"] }),
  startDate: day("strt_dt").notNull(),
  endDate: day("end_dt"), // empty: runs until the investor stops it
  nextRunDate: day("nxt_instl_dt"), // empty when nothing more is due
  pausedUntil: day("paus_untl_dt"),
  stoppedAt: ts("stop_ts"),
  stopReason: varchar("stop_rsn_txt", { length: 255 }),
  status: varchar("sts_cd", { length: 20, enum: ["PENDING", "ACTIVE", "PAUSED", "STOPPED", "COMPLETED"] }).default("PENDING").notNull(),
  ...audit(),
});

export const sipInstalments = pgTable("sip_instl", {
  id: id("sip_instl_id"),
  planId: ref("sip_plan_id").notNull(),
  orderNumber: varchar("instl_ref_num", { length: 64 }),
  instalmentNo: integer("instl_num").notNull(),
  dueOn: day("due_dt").notNull(),
  amount: money("instl_amt").notNull(),
  status: varchar("sts_cd", { length: 20, enum: ["DUE", "PAID", "SUBMITTED", "ALLOTTED", "FAILED", "SKIPPED"] }).default("DUE").notNull(),
  exchangeRefId: varchar("exch_ref_num", { length: 64 }),
  failureReason: varchar("fail_rsn_txt", { length: 500 }),
  ...audit(),
});

// Belongs to one lump-sum basket or one SIP instalment.
export const payments = pgTable("pymt", {
  id: id("pymt_id"),
  reference: varchar("ref_num", { length: 64 }),
  investorId: ref("ivstr_id"),
  basketId: ref("ord_id"),
  sipInstalmentId: ref("sip_instl_id"),
  bankAccountId: ref("bnk_acct_id"),
  mandateId: ref("mndt_id"),
  method: varchar("pymt_mthd_cd", { length: 20, enum: ["UPI", "NET_BANKING", "UPI_AUTOPAY", "ENACH"] }).notNull(), // the last two: through a mandate
  amount: money("pymt_amt").notNull(),
  status: paymentStatus("sts_cd").default("PENDING").notNull(),
  providerRef: varchar("prvdr_ref_num", { length: 200 }),
  paymentUrl: varchar("pymt_url_txt", { length: 1024 }),
  failureReason: varchar("fail_rsn_txt", { length: 500 }),
  paidAt: ts("paid_ts"),
  ...audit(),
});

export const folios = pgTable("folio", {
  id: id("folio_id"),
  folioNumber: varchar("folio_num", { length: 40 }).notNull(),
  amcId: ref("amc_id").notNull(),
  investorId: ref("ivstr_id").notNull(),
  partnerId: ref("prtnr_id"), // empty for Surgam Direct
  holdingMode: varchar("hldg_mode_cd", { length: 20, enum: ["SINGLE", "JOINT", "ANYONE_OR_SURVIVOR"] }).default("SINGLE").notNull(),
  ...audit(),
});

// The investor is the folio's.
export const holdings = pgTable("hldg", {
  id: id("hldg_id"),
  folioId: ref("folio_id").notNull(),
  schemeId: ref("schm_id").notNull(),
  units: units("unt_qty").notNull(),
  investedValue: money("cost_amt").notNull(),
  currentValue: money("mkt_val_amt"),
  averageNav: nav("avg_nav_amt"),
  xirr: pct("xirr_pct"),
  lastNav: nav("last_nav_amt"),
  lastTransactionOn: day("last_txn_dt"),
  lastSyncedAt: ts("last_sync_ts"),
  ...audit(),
});

// Units confirmed by the exchange or registrar. The only source for holdings. Never updated or deleted.
// The investor is the folio's.
export const transactions = pgTable("txn", {
  id: id("txn_id"),
  folioId: ref("folio_id").notNull(),
  schemeId: ref("schm_id").notNull(),
  orderId: ref("ord_line_id"),
  sipInstalmentId: ref("sip_instl_id"),
  goalId: ref("goal_id"),
  type: varchar("txn_typ_cd", { length: 20, enum: ["PURCHASE", "SIP", "REDEMPTION", "SWITCH_IN", "SWITCH_OUT", "IDCW"] }).notNull(),
  tradeDate: day("trd_dt").notNull(),
  amount: money("txn_amt").notNull(),
  units: units("unt_qty").default("0").notNull(),
  nav: nav("nav_amt"),
  source: varchar("src_cd", { length: 30 }).notNull(),
  sourceRef: varchar("src_ref_num", { length: 200 }).notNull(),
  ...audit(),
});

// ============================================================================
// 5. Compliance, payouts, audit, exchange calls
// ============================================================================

export const complianceAlerts = pgTable("cmplnc_alrt", {
  id: id("cmplnc_alrt_id"),
  alertType: varchar("alrt_typ_cd", { length: 40, enum: ["RISK_MISMATCH", "CHURN_SWITCH_UNDER_12M", "REDEMPTION_POST_BANK_CHANGE", "AML_HIGH_VALUE", "PARTNER_REGISTRATION_LAPSE", "CHANNEL_CONFLICT_ATTEMPT"] }).notNull(),
  severity: varchar("svrty_cd", { length: 20, enum: ["LOW", "MEDIUM", "HIGH", "CRITICAL"] }).notNull(),
  investorId: ref("ivstr_id"),
  partnerId: ref("prtnr_id"),
  orderId: ref("ord_line_id"),
  detailsJson: jsonb("dtl_json").notNull(),
  reviewedByUserId: ref("rvw_by_usr_id"),
  resolutionNote: text("rslv_note_txt"),
  status: varchar("sts_cd", { length: 20, enum: ["OPEN", "INVESTIGATING", "RESOLVED", "REPORTED_TO_PO"] }).default("OPEN").notNull(),
  ...audit(),
});

export const partnerPayoutStatements = pgTable("prtnr_pyout_stmt", {
  id: id("prtnr_pyout_stmt_id"),
  partnerId: ref("prtnr_id").notNull(),
  periodMonth: varchar("prd_mo_cd", { length: 7 }).notNull(), // YYYY-MM
  grossBrokerage: money("gross_comm_amt").notNull(),
  partnerSharePct: pct("prtnr_shr_pct").notNull(),
  calculatedPayout: money("calc_pyout_amt").notNull(),
  platformFeeDeduction: money("pltfm_fee_amt").default("0"),
  tdsDeducted: money("tds_amt").notNull(),
  gstAmount: money("gst_amt").default("0"),
  clawbackAdjustments: money("clwbk_adj_amt").default("0"),
  netDisbursed: money("net_disb_amt").notNull(),
  disbursementBankRef: varchar("disb_bnk_ref_num", { length: 64 }),
  status: varchar("sts_cd", { length: 20, enum: ["CALCULATED", "DISPUTED", "CHECKED", "DISBURSED"] }).default("CALCULATED").notNull(),
  ...audit(),
});

/** What an audit event is about. */
export const AUDIT_ENTITIES = ["USER", "INVESTOR_PROFILE", "RISK_PROFILE", "ONBOARDING_APPLICATION", "BANK_ACCOUNT", "MANDATE", "ORDER", "SIP_PLAN"] as const;
export const immutableAuditLogs = pgTable("aud_evnt", {
  id: id("aud_evnt_id"),
  actorUserId: ref("usr_id"),
  actorRole: varchar("actr_role_cd", { length: 32 }),
  action: varchar("evnt_typ_cd", { length: 80 }).notNull(), // e.g. ORDER_PLACED
  outcome: varchar("otcm_cd", { length: 20, enum: ["SUCCESS", "FAILURE"] }).notNull(),
  entityName: varchar("enty_typ_cd", { length: 60, enum: AUDIT_ENTITIES }),
  entityId: bigint("enty_id", { mode: "number" }),
  ipAddress: inet("ip_addr"),
  userAgent: text("usr_agnt_txt"),
  stateHash: varchar("st_hash", { length: 128 }), // SHA-256 of what was done
  ...audit(),
});

// Every call to the exchange: written before it is sent and completed when the reply (or the silence) is known.
// Requests and replies are encrypted, and passwords and session tokens are removed before they get here.
export const bseRequests = pgTable("bse_rqst", {
  id: id("bse_rqst_id"),
  correlationId: varchar("corr_id", { length: 40 }).notNull(),
  service: varchar("svc_nm", { length: 32 }).notNull(),
  operation: varchar("oper_nm", { length: 64 }).notNull(),
  reference: varchar("ref_num", { length: 64 }), // our order number, client code and so on
  url: varchar("url_txt", { length: 255 }).notNull(),
  // SENT until the reply is known. UNKNOWN means we do not know whether BSE acted: look before sending again.
  status: varchar("sts_cd", { length: 20, enum: ["SENT", "OK", "FAILED", "UNKNOWN"] }).default("SENT").notNull(),
  httpStatus: integer("http_sts_num"),
  requestEncrypted: text("rqst_encr_txt").notNull(),
  responseEncrypted: text("resp_encr_txt"),
  error: varchar("err_txt", { length: 255 }),
  durationMs: integer("dur_ms_cnt"),
  completedAt: ts("fnsh_ts"),
  ...audit(),
});

// Every verified provider callback, stored before it is processed. A repeat is processed once.
export const providerEvents = pgTable("prvdr_evnt", {
  id: id("prvdr_evnt_id"),
  provider: varchar("prvdr_cd", { length: 50 }).notNull(),
  externalEventId: varchar("extl_evnt_id", { length: 200 }).notNull(),
  eventType: varchar("evnt_typ_cd", { length: 100 }).notNull(),
  payloadJson: jsonb("pyld_json").notNull(), // always {}: the payload may hold private data, so it is kept encrypted
  payloadEncrypted: text("pyld_encr_txt"),
  signatureValid: boolean("sign_vld_ind").notNull(),
  processedAt: ts("proc_ts"),
  error: text("err_txt"),
  ...audit(),
});

// Fixed-window request counters shared by all API instances.
export const rateLimits = pgTable("rt_lmt", {
  id: id("rt_lmt_id"),
  bucket: varchar("bckt_txt", { length: 128 }).notNull(),
  hits: integer("hit_cnt").default(0).notNull(),
  expiresAt: ts("expr_ts").notNull(),
  ...audit(),
});

export const jobLocks = pgTable("job_lock", {
  id: id("job_lock_id"),
  name: varchar("job_nm", { length: 64 }).notNull(),
  lockedUntil: ts("lock_untl_ts").notNull(),
  ...audit(),
});

// ============================================================================
// 6. Content and support
// ============================================================================

// Articles and legal pages. A published row replaces the built-in text.
export const contentItems = pgTable("cntnt_item", {
  id: id("cntnt_item_id"),
  itemType: varchar("item_typ_cd", { length: 20, enum: ["ARTICLE", "PAGE"] }).notNull(),
  slug: varchar("slug_txt", { length: 120 }).notNull(),
  language: varchar("lang_cd", { length: 5, enum: ["en", "hi", "mr"] }).default("en").notNull(),
  version: integer("cntnt_ver_num").default(1).notNull(),
  title: varchar("ttl_txt", { length: 300 }).notNull(),
  summary: varchar("smry_txt", { length: 1000 }),
  iconKey: varchar("icon_cd", { length: 60 }),
  bodyJson: jsonb("body_json").notNull(), // a list of { heading, body }
  publishedAt: ts("publ_ts"), // empty while a draft
  ...audit(),
});

/** Sakhi's approved answers. A row replaces or adds to the built-in ones. */
export const assistantTopics = pgTable("asstnt_topic", {
  id: id("asstnt_topic_id"),
  code: varchar("topic_cd", { length: 80 }).notNull(), // e.g. NAV_CUTOFF
  language: varchar("lang_cd", { length: 5, enum: ["en", "hi", "mr"] }).default("en").notNull(),
  keywords: text("kywd_txt").array().notNull(),
  answer: text("ans_txt").notNull(),
  actions: jsonb("actn_json").$type<{ label: string; route: string }[]>().notNull().default([]),
  offerTeam: boolean("ofr_team_ind").default(false).notNull(),
  ...audit(),
});

export const supportConversations = pgTable("supp_cnvrs", {
  id: id("supp_cnvrs_id"),
  userId: ref("usr_id").notNull(), // the app uses the newest
  partnerId: ref("prtnr_id"),
  status: varchar("sts_cd", { length: 20, enum: ["OPEN", "CLOSED"] }).default("OPEN").notNull(),
  lastMessageAt: ts("last_msg_ts"),
  ...audit(),
});

export const supportMessages = pgTable("supp_msg", {
  id: id("supp_msg_id"),
  conversationId: ref("cnvrs_id"),
  senderType: varchar("sndr_typ_cd", { length: 20, enum: ["INVESTOR", "ASSISTANT", "ADVISOR"] }).notNull(),
  senderUserId: ref("sndr_usr_id"),
  body: text("body_txt").notNull(),
  ...audit(),
});

export const callbackRequests = pgTable("clbk_rqst", {
  id: id("clbk_rqst_id"),
  reference: varchar("ref_num", { length: 40 }).notNull(),
  userId: ref("usr_id"), // empty when signed out
  mobile: varchar("mob_num", { length: 16 }),
  topic: varchar("topic_txt", { length: 200 }).notNull(),
  slot: varchar("slot_txt", { length: 120 }), // as the investor saw it, e.g. "today, 4-6 PM"
  slotStart: ts("slot_strt_ts").notNull(),
  slotEnd: ts("slot_end_ts").notNull(),
  status: varchar("sts_cd", { length: 20, enum: ["REQUESTED", "ASSIGNED", "COMPLETED", "CANCELLED"] }).default("REQUESTED").notNull(),
  assignedToUserId: ref("asgn_to_usr_id"),
  ...audit(),
});

export type User = typeof users.$inferSelect;
