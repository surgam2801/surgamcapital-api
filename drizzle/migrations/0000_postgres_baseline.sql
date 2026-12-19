CREATE TYPE "public"."amcs_rta_type" AS ENUM('CAMS', 'KFINTECH');--> statement-breakpoint
CREATE TYPE "public"."bank_accounts_account_type" AS ENUM('SAVINGS', 'CURRENT', 'NRE', 'NRO');--> statement-breakpoint
CREATE TYPE "public"."bank_accounts_penny_drop_status" AS ENUM('PENDING', 'VERIFIED', 'FAILED', 'MISMATCH');--> statement-breakpoint
CREATE TYPE "public"."callback_requests_status" AS ENUM('REQUESTED', 'ASSIGNED', 'DONE', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."compliance_alerts_alert_type" AS ENUM('RISK_MISMATCH', 'CHURN_SWITCH_UNDER_12M', 'REDEMPTION_POST_BANK_CHANGE', 'AML_HIGH_VALUE', 'PARTNER_REGISTRATION_LAPSE', 'CHANNEL_CONFLICT_ATTEMPT');--> statement-breakpoint
CREATE TYPE "public"."compliance_alerts_severity" AS ENUM('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');--> statement-breakpoint
CREATE TYPE "public"."compliance_alerts_status" AS ENUM('OPEN', 'INVESTIGATING', 'RESOLVED', 'REPORTED_TO_PO');--> statement-breakpoint
CREATE TYPE "public"."content_items_item_type" AS ENUM('ARTICLE', 'PAGE', 'ASSISTANT_TOPIC');--> statement-breakpoint
CREATE TYPE "public"."content_items_language" AS ENUM('en', 'hi', 'mr');--> statement-breakpoint
CREATE TYPE "public"."family_group_members_access_status" AS ENUM('INVITED', 'GRANTED', 'REVOKED');--> statement-breakpoint
CREATE TYPE "public"."folios_holding_mode" AS ENUM('SINGLE', 'JOINT', 'ANYONE_SURVIVOR');--> statement-breakpoint
CREATE TYPE "public"."investor_profiles_gender" AS ENUM('MALE', 'FEMALE', 'OTHER');--> statement-breakpoint
CREATE TYPE "public"."investor_profiles_kra_status" AS ENUM('VALIDATED', 'REGISTERED', 'ON_HOLD', 'REJECTED', 'NOT_CHECKED');--> statement-breakpoint
CREATE TYPE "public"."investor_profiles_tax_status" AS ENUM('RESIDENT_INDIVIDUAL', 'NRI', 'HUF', 'MINOR');--> statement-breakpoint
CREATE TYPE "public"."kyc_applications_status" AS ENUM('NOT_STARTED', 'OTP_SENT', 'SELFIE_REQUIRED', 'READY_TO_SUBMIT', 'UNDER_REVIEW', 'COMPLETED', 'REJECTED');--> statement-breakpoint
CREATE TYPE "public"."mandates_mandate_type" AS ENUM('UPI_AUTOPAY', 'E_NACH');--> statement-breakpoint
CREATE TYPE "public"."mandates_status" AS ENUM('PENDING', 'ACTIVE', 'PAUSED', 'REJECTED', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."order_baskets_mode" AS ENUM('SIP', 'LUMPSUM', 'REDEMPTION');--> statement-breakpoint
CREATE TYPE "public"."order_baskets_status" AS ENUM('PENDING', 'PROCESSING', 'SUCCESSFUL', 'FAILED');--> statement-breakpoint
CREATE TYPE "public"."orders_approval_channel" AS ENUM('WHATSAPP_OTP', 'SMS_OTP', 'APP_BIOMETRIC');--> statement-breakpoint
CREATE TYPE "public"."orders_approval_status" AS ENUM('PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'EXPIRED');--> statement-breakpoint
CREATE TYPE "public"."orders_exchange_status" AS ENUM('QUEUED', 'SUBMITTED', 'ACCEPTED', 'REJECTED', 'ALLOTTED', 'FAILED');--> statement-breakpoint
CREATE TYPE "public"."orders_order_type" AS ENUM('PURCHASE', 'SIP', 'REDEMPTION', 'SWITCH', 'STP', 'SWP', 'CANCELLATION');--> statement-breakpoint
CREATE TYPE "public"."orders_suitability_status" AS ENUM('PASSED', 'OVERRIDDEN_WITH_CONSENT', 'BLOCKED', 'NOT_ASSESSED');--> statement-breakpoint
CREATE TYPE "public"."otp_challenges_purpose" AS ENUM('REGISTRATION', 'LOGIN', 'PASSWORD_RESET', 'ORDER');--> statement-breakpoint
CREATE TYPE "public"."partner_payout_statements_status" AS ENUM('CALCULATED', 'DISPUTED', 'CHECKED', 'DISBURSED');--> statement-breakpoint
CREATE TYPE "public"."partner_profiles_compliance_status" AS ENUM('PENDING', 'APPROVED', 'SUSPENDED', 'TERMINATED');--> statement-breakpoint
CREATE TYPE "public"."partner_profiles_model_type" AS ENUM('MODEL_A', 'MODEL_B');--> statement-breakpoint
CREATE TYPE "public"."payments_method" AS ENUM('UPI', 'NET_BANKING', 'MANDATE');--> statement-breakpoint
CREATE TYPE "public"."payments_status" AS ENUM('PENDING', 'SUCCESS', 'FAILED');--> statement-breakpoint
CREATE TYPE "public"."recurring_plans_frequency" AS ENUM('MONTHLY', 'QUARTERLY');--> statement-breakpoint
CREATE TYPE "public"."recurring_plans_plan_type" AS ENUM('SIP', 'STP', 'SWP');--> statement-breakpoint
CREATE TYPE "public"."recurring_plans_status" AS ENUM('ACTIVE', 'PAUSED', 'STOPPED');--> statement-breakpoint
CREATE TYPE "public"."risk_profiles_tier" AS ENUM('CONSERVATIVE', 'MODERATE', 'GROWTH', 'AGGRESSIVE');--> statement-breakpoint
CREATE TYPE "public"."schemes_category" AS ENUM('EQUITY', 'DEBT', 'HYBRID', 'SOLUTION', 'OTHER');--> statement-breakpoint
CREATE TYPE "public"."schemes_option_type" AS ENUM('GROWTH', 'IDCW_PAYOUT', 'IDCW_REINVESTMENT');--> statement-breakpoint
CREATE TYPE "public"."schemes_plan_type" AS ENUM('REGULAR');--> statement-breakpoint
CREATE TYPE "public"."sip_instalments_status" AS ENUM('DUE', 'PAID', 'SUBMITTED', 'ALLOTTED', 'FAILED', 'SKIPPED');--> statement-breakpoint
CREATE TYPE "public"."support_conversations_status" AS ENUM('OPEN', 'CLOSED');--> statement-breakpoint
CREATE TYPE "public"."support_messages_sender_type" AS ENUM('INVESTOR', 'ADVISOR');--> statement-breakpoint
CREATE TYPE "public"."transactions_type" AS ENUM('PURCHASE', 'SIP', 'REDEMPTION', 'SWITCH_IN', 'SWITCH_OUT');--> statement-breakpoint
CREATE TYPE "public"."users_language" AS ENUM('en', 'hi', 'mr');--> statement-breakpoint
CREATE TYPE "public"."users_role" AS ENUM('INVESTOR', 'PARTNER_MFD', 'PARTNER_STAFF', 'SURGAM_RM', 'OPS_EXECUTIVE', 'COMPLIANCE_OFFICER', 'PRINCIPAL_OFFICER', 'FINANCE_CONTROLLER', 'PLATFORM_ADMIN');--> statement-breakpoint
CREATE TYPE "public"."users_status" AS ENUM('ACTIVE', 'SUSPENDED', 'BLOCKED');--> statement-breakpoint
CREATE TYPE "public"."users_theme" AS ENUM('light', 'dark', 'rose');--> statement-breakpoint
CREATE TABLE "amcs" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "amcs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"amc_code" varchar(32) NOT NULL,
	"name" varchar(255) NOT NULL,
	"rta_type" "amcs_rta_type",
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "amcs_amc_code_unique" UNIQUE("amc_code")
);
--> statement-breakpoint
CREATE TABLE "bank_accounts" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "bank_accounts_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"investor_id" integer NOT NULL,
	"account_number_encrypted" varchar(255) NOT NULL,
	"account_number_masked" varchar(32) NOT NULL,
	"account_hash" varchar(64),
	"ifsc_code" varchar(16) NOT NULL,
	"bank_name" varchar(128) NOT NULL,
	"account_type" "bank_accounts_account_type" DEFAULT 'SAVINGS' NOT NULL,
	"penny_drop_status" "bank_accounts_penny_drop_status" DEFAULT 'PENDING' NOT NULL,
	"penny_drop_name_match_score" numeric(5, 2),
	"is_primary" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "benchmark_index_values" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "benchmark_index_values_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"benchmark_code" varchar(64) NOT NULL,
	"value_on" date NOT NULL,
	"close_value" numeric(14, 4) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "callback_requests" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "callback_requests_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"reference" varchar(32) NOT NULL,
	"user_id" integer,
	"mobile" varchar(15) NOT NULL,
	"topic" varchar(120) NOT NULL,
	"slot" varchar(120) NOT NULL,
	"status" "callback_requests_status" DEFAULT 'REQUESTED' NOT NULL,
	"assigned_to_user_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "callback_requests_reference_unique" UNIQUE("reference")
);
--> statement-breakpoint
CREATE TABLE "compliance_alerts" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "compliance_alerts_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"alert_type" "compliance_alerts_alert_type" NOT NULL,
	"severity" "compliance_alerts_severity" NOT NULL,
	"investor_id" integer,
	"partner_id" integer,
	"order_id" integer,
	"details_json" jsonb NOT NULL,
	"reviewed_by_user_id" integer,
	"resolution_note" text,
	"status" "compliance_alerts_status" DEFAULT 'OPEN' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "content_items" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "content_items_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"item_type" "content_items_item_type" NOT NULL,
	"slug" varchar(80) NOT NULL,
	"language" "content_items_language" DEFAULT 'en' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"title" varchar(255) NOT NULL,
	"summary" varchar(500),
	"icon_key" varchar(64),
	"body_json" jsonb NOT NULL,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dpdp_consent_store" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "dpdp_consent_store_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"user_id" integer NOT NULL,
	"purpose" varchar(128) NOT NULL,
	"consent_given" boolean NOT NULL,
	"version" varchar(16) NOT NULL,
	"ip_address" varchar(45),
	"user_agent" text,
	"withdrawn_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "family_group_members" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "family_group_members_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"family_group_id" integer NOT NULL,
	"investor_id" integer NOT NULL,
	"display_name" varchar(100) NOT NULL,
	"relationship" varchar(64),
	"access_status" "family_group_members_access_status" DEFAULT 'INVITED' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "family_groups" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "family_groups_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"primary_investor_id" integer NOT NULL,
	"group_name" varchar(100) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "folios" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "folios_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"folio_number" varchar(64) NOT NULL,
	"amc_id" integer NOT NULL,
	"investor_id" integer NOT NULL,
	"partner_id" integer,
	"holding_mode" "folios_holding_mode" DEFAULT 'SINGLE' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "goal_plan_lines" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "goal_plan_lines_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"goal_id" integer NOT NULL,
	"scheme_id" integer NOT NULL,
	"share_pct" numeric(5, 2) NOT NULL,
	"set_by_user_id" integer,
	"valid_to" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "holdings" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "holdings_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"folio_id" integer NOT NULL,
	"scheme_id" integer NOT NULL,
	"investor_id" integer NOT NULL,
	"units" numeric(18, 4) DEFAULT '0.0000' NOT NULL,
	"current_value" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"invested_value" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"average_nav" numeric(12, 4),
	"xirr" numeric(9, 2),
	"last_nav" numeric(12, 4),
	"last_synced_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "immutable_audit_logs" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "immutable_audit_logs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"actor_user_id" integer NOT NULL,
	"actor_role" varchar(32) NOT NULL,
	"action" varchar(64) NOT NULL,
	"entity_name" varchar(64) NOT NULL,
	"entity_id" varchar(64) NOT NULL,
	"ip_address" varchar(45),
	"user_agent" text,
	"state_hash" varchar(128) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "investment_goals" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "investment_goals_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"investor_id" integer NOT NULL,
	"name" varchar(60) NOT NULL,
	"kind" varchar(40) NOT NULL,
	"target_today" numeric(14, 2) NOT NULL,
	"years" integer NOT NULL,
	"inflation_pct" numeric(5, 2) NOT NULL,
	"return_pct" numeric(5, 2) NOT NULL,
	"target_year" integer,
	"target_amount" numeric(14, 2),
	"required_monthly_sip" numeric(12, 2),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "investor_profiles" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "investor_profiles_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"user_id" integer NOT NULL,
	"family_group_id" integer,
	"channel_tag" varchar(64) DEFAULT 'SURGAM_DIRECT' NOT NULL,
	"partner_id" integer,
	"pan_number_encrypted" varchar(255),
	"pan_number_masked" varchar(16),
	"pan_hash" varchar(64),
	"kra_status" "investor_profiles_kra_status" DEFAULT 'NOT_CHECKED' NOT NULL,
	"date_of_birth" date,
	"gender" "investor_profiles_gender",
	"tax_status" "investor_profiles_tax_status" DEFAULT 'RESIDENT_INDIVIDUAL' NOT NULL,
	"pep_flag" boolean DEFAULT false NOT NULL,
	"vulnerable_flag" boolean DEFAULT false NOT NULL,
	"next_review_on" date,
	"nominee_opt_out_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "investor_profiles_user_id_unique" UNIQUE("user_id"),
	CONSTRAINT "investor_profiles_pan_hash_unique" UNIQUE("pan_hash")
);
--> statement-breakpoint
CREATE TABLE "job_locks" (
	"name" varchar(64) PRIMARY KEY NOT NULL,
	"locked_until" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "kyc_applications" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "kyc_applications_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"reference" varchar(32) NOT NULL,
	"user_id" integer NOT NULL,
	"status" "kyc_applications_status" DEFAULT 'NOT_STARTED' NOT NULL,
	"pan_encrypted" varchar(255),
	"pan_masked" varchar(16),
	"pan_hash" varchar(64),
	"aadhaar_last4" varchar(4),
	"otp_sent_to" varchar(32),
	"otp_attempts" integer DEFAULT 0 NOT NULL,
	"provider_ref" varchar(128),
	"details_encrypted" text,
	"selfie_key" varchar(128),
	"selfie_sha256" varchar(64),
	"face_match_score" numeric(5, 2),
	"rejection_reason" varchar(500),
	"submitted_at" timestamp with time zone,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "kyc_applications_reference_unique" UNIQUE("reference"),
	CONSTRAINT "kyc_applications_user_id_unique" UNIQUE("user_id"),
	CONSTRAINT "kyc_applications_provider_ref_unique" UNIQUE("provider_ref")
);
--> statement-breakpoint
CREATE TABLE "kyc_status_history" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "kyc_status_history_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"application_id" integer NOT NULL,
	"from_status" varchar(32),
	"to_status" varchar(32) NOT NULL,
	"reason" varchar(500),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mandates" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "mandates_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"investor_id" integer NOT NULL,
	"bank_account_id" integer NOT NULL,
	"mandate_type" "mandates_mandate_type" NOT NULL,
	"umrn" varchar(64),
	"provider_ref" varchar(128),
	"authorisation_url" varchar(1024),
	"max_amount" numeric(12, 2) NOT NULL,
	"start_date" timestamp with time zone NOT NULL,
	"end_date" timestamp with time zone,
	"status" "mandates_status" DEFAULT 'PENDING' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mandates_provider_ref_unique" UNIQUE("provider_ref")
);
--> statement-breakpoint
CREATE TABLE "nav_history" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "nav_history_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"scheme_id" integer NOT NULL,
	"nav_date" timestamp with time zone NOT NULL,
	"nav_value" numeric(12, 4) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nominees" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "nominees_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"investor_id" integer NOT NULL,
	"name" varchar(255) NOT NULL,
	"relationship" varchar(64) NOT NULL,
	"date_of_birth" date NOT NULL,
	"allocation_pct" numeric(5, 2) NOT NULL,
	"is_minor" boolean DEFAULT false NOT NULL,
	"guardian_name" varchar(255),
	"guardian_pan_masked" varchar(16),
	"opt_out_signed" boolean DEFAULT false NOT NULL,
	"removed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "order_baskets" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "order_baskets_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"reference" varchar(32) NOT NULL,
	"investor_id" integer NOT NULL,
	"partner_id" integer,
	"mode" "order_baskets_mode" NOT NULL,
	"goal_id" integer,
	"total_amount" numeric(14, 2),
	"status" "order_baskets_status" DEFAULT 'PENDING' NOT NULL,
	"first_debit_on" date,
	"expected_payout_on" date,
	"otp_challenge_id" integer NOT NULL,
	"idempotency_key" varchar(128) NOT NULL,
	"request_hash" varchar(64) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_baskets_reference_unique" UNIQUE("reference"),
	CONSTRAINT "order_baskets_otp_challenge_id_unique" UNIQUE("otp_challenge_id")
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "orders_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"order_number" varchar(64) NOT NULL,
	"basket_id" integer,
	"goal_id" integer,
	"exchange_ref_id" varchar(64),
	"investor_id" integer NOT NULL,
	"partner_id" integer,
	"folio_id" integer,
	"scheme_id" integer NOT NULL,
	"order_type" "orders_order_type" NOT NULL,
	"amount" numeric(14, 2),
	"units" numeric(18, 4),
	"approval_status" "orders_approval_status" DEFAULT 'PENDING_APPROVAL' NOT NULL,
	"approved_at" timestamp with time zone,
	"approval_channel" "orders_approval_channel",
	"suitability_status" "orders_suitability_status" NOT NULL,
	"exchange_status" "orders_exchange_status" DEFAULT 'QUEUED' NOT NULL,
	"rejection_reason" text,
	"allotted_units" numeric(18, 4),
	"allotted_nav" numeric(12, 4),
	"allotted_amount" numeric(14, 2),
	"allotted_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "orders_order_number_unique" UNIQUE("order_number")
);
--> statement-breakpoint
CREATE TABLE "otp_challenges" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "otp_challenges_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"public_id" varchar(36) NOT NULL,
	"purpose" "otp_challenges_purpose" NOT NULL,
	"user_id" integer,
	"otp_hash" varchar(64) NOT NULL,
	"masked_destination" varchar(32) NOT NULL,
	"payload_encrypted" text,
	"context_hash" varchar(64),
	"attempts" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "otp_challenges_public_id_unique" UNIQUE("public_id")
);
--> statement-breakpoint
CREATE TABLE "partner_payout_statements" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "partner_payout_statements_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"partner_id" integer NOT NULL,
	"period_month" varchar(7) NOT NULL,
	"gross_brokerage" numeric(14, 2) NOT NULL,
	"partner_share_pct" numeric(5, 2) NOT NULL,
	"calculated_payout" numeric(14, 2) NOT NULL,
	"platform_fee_deduction" numeric(10, 2) DEFAULT '0.00',
	"tds_deducted" numeric(10, 2) NOT NULL,
	"gst_amount" numeric(10, 2) DEFAULT '0.00',
	"clawback_adjustments" numeric(10, 2) DEFAULT '0.00',
	"net_disbursed" numeric(14, 2) NOT NULL,
	"disbursement_bank_ref" varchar(64),
	"status" "partner_payout_statements_status" DEFAULT 'CALCULATED' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "partner_profiles" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "partner_profiles_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"user_id" integer NOT NULL,
	"partner_code" varchar(32) NOT NULL,
	"business_name" varchar(255) NOT NULL,
	"arn" varchar(32) NOT NULL,
	"arn_expiry_date" timestamp with time zone NOT NULL,
	"euin" varchar(32) NOT NULL,
	"nism_number" varchar(64) NOT NULL,
	"nism_expiry_date" timestamp with time zone NOT NULL,
	"phone" varchar(15),
	"model_type" "partner_profiles_model_type" DEFAULT 'MODEL_A' NOT NULL,
	"revenue_share_pct" numeric(5, 2) DEFAULT '80.00',
	"platform_fee_monthly" numeric(10, 2) DEFAULT '0.00',
	"founding_partner" boolean DEFAULT false NOT NULL,
	"compliance_status" "partner_profiles_compliance_status" DEFAULT 'PENDING' NOT NULL,
	"compliance_approved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "partner_profiles_user_id_unique" UNIQUE("user_id"),
	CONSTRAINT "partner_profiles_partner_code_unique" UNIQUE("partner_code"),
	CONSTRAINT "partner_profiles_arn_unique" UNIQUE("arn")
);
--> statement-breakpoint
CREATE TABLE "payments" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "payments_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"reference" varchar(64) NOT NULL,
	"investor_id" integer NOT NULL,
	"basket_id" integer,
	"sip_instalment_id" integer,
	"bank_account_id" integer NOT NULL,
	"mandate_id" integer,
	"method" "payments_method" NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"status" "payments_status" DEFAULT 'PENDING' NOT NULL,
	"provider_ref" varchar(128),
	"payment_url" varchar(1024),
	"failure_reason" varchar(500),
	"paid_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payments_reference_unique" UNIQUE("reference"),
	CONSTRAINT "payments_basket_id_unique" UNIQUE("basket_id"),
	CONSTRAINT "payments_sip_instalment_id_unique" UNIQUE("sip_instalment_id"),
	CONSTRAINT "payments_provider_ref_unique" UNIQUE("provider_ref")
);
--> statement-breakpoint
CREATE TABLE "provider_events" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "provider_events_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"provider" varchar(32) NOT NULL,
	"external_event_id" varchar(128) NOT NULL,
	"event_type" varchar(64) NOT NULL,
	"payload_encrypted" text NOT NULL,
	"processed_at" timestamp with time zone,
	"error" varchar(500),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rate_limits" (
	"bucket" varchar(128) PRIMARY KEY NOT NULL,
	"hits" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "recurring_plans" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "recurring_plans_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"plan_type" "recurring_plans_plan_type" NOT NULL,
	"order_id" integer,
	"goal_id" integer,
	"investor_id" integer NOT NULL,
	"partner_id" integer,
	"folio_id" integer,
	"scheme_id" integer NOT NULL,
	"target_scheme_id" integer,
	"mandate_id" integer,
	"frequency" "recurring_plans_frequency" DEFAULT 'MONTHLY' NOT NULL,
	"execution_day" integer NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"step_up_pct" numeric(5, 2) DEFAULT '0.00',
	"step_up_frequency_months" integer DEFAULT 12,
	"next_run_date" timestamp with time zone NOT NULL,
	"start_date" date,
	"paused_until" date,
	"stopped_at" timestamp with time zone,
	"stop_reason" varchar(255),
	"status" "recurring_plans_status" DEFAULT 'ACTIVE' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "refresh_tokens" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "refresh_tokens_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"session_id" integer NOT NULL,
	"token_hash" varchar(64) NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "refresh_tokens_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "risk_profiles" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "risk_profiles_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"investor_id" integer NOT NULL,
	"score" integer NOT NULL,
	"tier" "risk_profiles_tier" NOT NULL,
	"responses_json" jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "scheme_commission_rates" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "scheme_commission_rates_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"scheme_id" integer NOT NULL,
	"trail_pct" numeric(6, 3) NOT NULL,
	"effective_from" date NOT NULL,
	"effective_to" date
);
--> statement-breakpoint
CREATE TABLE "scheme_recommendations" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "scheme_recommendations_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"scheme_id" integer NOT NULL,
	"partner_id" integer,
	"note" varchar(500),
	"is_core_pick" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"valid_to" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "scheme_returns" (
	"amfi_code" varchar(32) PRIMARY KEY NOT NULL,
	"nav_date" date,
	"metrics_json" jsonb NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "schemes" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "schemes_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"amc_id" integer NOT NULL,
	"amfi_code" varchar(32) NOT NULL,
	"isin" varchar(32),
	"scheme_name" varchar(255) NOT NULL,
	"category" "schemes_category" NOT NULL,
	"sub_category" varchar(64) NOT NULL,
	"plan_type" "schemes_plan_type" DEFAULT 'REGULAR' NOT NULL,
	"option_type" "schemes_option_type" NOT NULL,
	"riskometer_level" integer,
	"min_lumpsum_amount" numeric(12, 2),
	"min_sip_amount" numeric(12, 2),
	"expense_ratio" numeric(6, 3),
	"aum_crore" numeric(14, 2),
	"benchmark_name" varchar(255),
	"benchmark_code" varchar(64),
	"fund_manager" varchar(255),
	"inception_date" date,
	"exit_load" varchar(500),
	"investment_objective" text,
	"details_source" varchar(64),
	"details_updated_at" timestamp with time zone,
	"purchase_allowed" boolean DEFAULT true NOT NULL,
	"sip_allowed" boolean DEFAULT true NOT NULL,
	"cutoff_time" varchar(8) DEFAULT '14:00' NOT NULL,
	"exit_load_json" jsonb,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "schemes_amfi_code_unique" UNIQUE("amfi_code")
);
--> statement-breakpoint
CREATE TABLE "sip_instalments" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "sip_instalments_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"plan_id" integer NOT NULL,
	"investor_id" integer NOT NULL,
	"order_number" varchar(64) NOT NULL,
	"instalment_no" integer NOT NULL,
	"due_on" date NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"status" "sip_instalments_status" DEFAULT 'DUE' NOT NULL,
	"exchange_ref_id" varchar(64),
	"failure_reason" varchar(500),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sip_instalments_order_number_unique" UNIQUE("order_number")
);
--> statement-breakpoint
CREATE TABLE "support_conversations" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "support_conversations_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"user_id" integer NOT NULL,
	"partner_id" integer,
	"status" "support_conversations_status" DEFAULT 'OPEN' NOT NULL,
	"last_message_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "support_conversations_user_id_unique" UNIQUE("user_id")
);
--> statement-breakpoint
CREATE TABLE "support_messages" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "support_messages_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"conversation_id" integer NOT NULL,
	"sender_type" "support_messages_sender_type" NOT NULL,
	"sender_user_id" integer,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "target_allocations" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "target_allocations_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"investor_id" integer NOT NULL,
	"asset_class" varchar(32) NOT NULL,
	"target_pct" numeric(5, 2) NOT NULL,
	"set_by_user_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "transactions" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "transactions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"investor_id" integer NOT NULL,
	"folio_id" integer NOT NULL,
	"scheme_id" integer NOT NULL,
	"order_id" integer,
	"sip_instalment_id" integer,
	"goal_id" integer,
	"type" "transactions_type" NOT NULL,
	"trade_date" date NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"units" numeric(18, 4) NOT NULL,
	"nav" numeric(12, 4) NOT NULL,
	"source" varchar(32) NOT NULL,
	"source_ref" varchar(128) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_credentials" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "user_credentials_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"user_id" integer NOT NULL,
	"username" varchar(40) NOT NULL,
	"password_hash" varchar(255) NOT NULL,
	"password_changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_credentials_user_id_unique" UNIQUE("user_id"),
	CONSTRAINT "user_credentials_username_unique" UNIQUE("username")
);
--> statement-breakpoint
CREATE TABLE "user_sessions" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "user_sessions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"public_id" varchar(36) NOT NULL,
	"user_id" integer NOT NULL,
	"ip_address" varchar(45),
	"user_agent" varchar(255),
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_reason" varchar(32),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_sessions_public_id_unique" UNIQUE("public_id")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "users_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"open_id" varchar(64),
	"mobile" varchar(15) NOT NULL,
	"email" varchar(320),
	"name" varchar(255),
	"role" "users_role" DEFAULT 'INVESTOR' NOT NULL,
	"status" "users_status" DEFAULT 'ACTIVE' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_signed_in" timestamp with time zone,
	"language" "users_language" DEFAULT 'en' NOT NULL,
	"theme" "users_theme" DEFAULT 'light' NOT NULL,
	CONSTRAINT "users_open_id_unique" UNIQUE("open_id"),
	CONSTRAINT "users_mobile_unique" UNIQUE("mobile"),
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "watchlist_items" (
	"id" integer PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY (sequence name "watchlist_items_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"user_id" integer NOT NULL,
	"scheme_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "bank_accounts_investor_hash_uq" ON "bank_accounts" USING btree ("investor_id","account_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "benchmark_index_values_uq" ON "benchmark_index_values" USING btree ("benchmark_code","value_on");--> statement-breakpoint
CREATE INDEX "callback_requests_status_idx" ON "callback_requests" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "content_items_uq" ON "content_items" USING btree ("item_type","slug","language","version");--> statement-breakpoint
CREATE UNIQUE INDEX "family_group_members_uq" ON "family_group_members" USING btree ("family_group_id","investor_id");--> statement-breakpoint
CREATE INDEX "family_group_members_investor_idx" ON "family_group_members" USING btree ("investor_id");--> statement-breakpoint
CREATE UNIQUE INDEX "folios_amc_number_uq" ON "folios" USING btree ("amc_id","folio_number");--> statement-breakpoint
CREATE INDEX "folios_investor_idx" ON "folios" USING btree ("investor_id");--> statement-breakpoint
CREATE INDEX "goal_plan_lines_goal_idx" ON "goal_plan_lines" USING btree ("goal_id");--> statement-breakpoint
CREATE UNIQUE INDEX "holdings_folio_scheme_uq" ON "holdings" USING btree ("folio_id","scheme_id");--> statement-breakpoint
CREATE INDEX "holdings_investor_idx" ON "holdings" USING btree ("investor_id");--> statement-breakpoint
CREATE INDEX "investment_goals_investor_idx" ON "investment_goals" USING btree ("investor_id");--> statement-breakpoint
CREATE INDEX "kyc_applications_status_idx" ON "kyc_applications" USING btree ("status");--> statement-breakpoint
CREATE INDEX "kyc_status_history_application_idx" ON "kyc_status_history" USING btree ("application_id");--> statement-breakpoint
CREATE INDEX "mandates_investor_idx" ON "mandates" USING btree ("investor_id");--> statement-breakpoint
CREATE INDEX "nominees_investor_idx" ON "nominees" USING btree ("investor_id");--> statement-breakpoint
CREATE UNIQUE INDEX "order_baskets_idempotency_uq" ON "order_baskets" USING btree ("investor_id","idempotency_key");--> statement-breakpoint
CREATE INDEX "order_baskets_investor_status_idx" ON "order_baskets" USING btree ("investor_id","status");--> statement-breakpoint
CREATE INDEX "orders_basket_idx" ON "orders" USING btree ("basket_id");--> statement-breakpoint
CREATE INDEX "orders_investor_idx" ON "orders" USING btree ("investor_id");--> statement-breakpoint
CREATE INDEX "orders_exchange_status_idx" ON "orders" USING btree ("exchange_status");--> statement-breakpoint
CREATE INDEX "otp_challenges_user_idx" ON "otp_challenges" USING btree ("user_id","purpose");--> statement-breakpoint
CREATE INDEX "otp_challenges_expiry_idx" ON "otp_challenges" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "payments_status_idx" ON "payments" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "provider_events_uq" ON "provider_events" USING btree ("provider","external_event_id");--> statement-breakpoint
CREATE INDEX "rate_limits_expiry_idx" ON "rate_limits" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "recurring_plans_investor_idx" ON "recurring_plans" USING btree ("investor_id");--> statement-breakpoint
CREATE INDEX "recurring_plans_due_idx" ON "recurring_plans" USING btree ("status","next_run_date");--> statement-breakpoint
CREATE INDEX "refresh_tokens_session_idx" ON "refresh_tokens" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "scheme_commission_rates_scheme_idx" ON "scheme_commission_rates" USING btree ("scheme_id");--> statement-breakpoint
CREATE INDEX "scheme_recommendations_scheme_idx" ON "scheme_recommendations" USING btree ("scheme_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sip_instalments_plan_due_uq" ON "sip_instalments" USING btree ("plan_id","due_on");--> statement-breakpoint
CREATE INDEX "sip_instalments_status_idx" ON "sip_instalments" USING btree ("status");--> statement-breakpoint
CREATE INDEX "support_messages_conversation_idx" ON "support_messages" USING btree ("conversation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "target_allocations_investor_class_uq" ON "target_allocations" USING btree ("investor_id","asset_class");--> statement-breakpoint
CREATE UNIQUE INDEX "transactions_source_uq" ON "transactions" USING btree ("source","source_ref");--> statement-breakpoint
CREATE INDEX "transactions_investor_date_idx" ON "transactions" USING btree ("investor_id","trade_date");--> statement-breakpoint
CREATE INDEX "user_sessions_user_idx" ON "user_sessions" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "watchlist_items_user_scheme_uq" ON "watchlist_items" USING btree ("user_id","scheme_id");