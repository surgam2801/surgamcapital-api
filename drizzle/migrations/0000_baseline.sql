CREATE TABLE `amcs` (
	`id` int AUTO_INCREMENT NOT NULL,
	`amc_code` varchar(32) NOT NULL,
	`name` varchar(255) NOT NULL,
	`rta_type` enum('CAMS','KFINTECH') NOT NULL,
	`active` boolean NOT NULL DEFAULT true,
	CONSTRAINT `amcs_id` PRIMARY KEY(`id`),
	CONSTRAINT `amcs_amc_code_unique` UNIQUE(`amc_code`)
);
--> statement-breakpoint
CREATE TABLE `bank_accounts` (
	`id` int AUTO_INCREMENT NOT NULL,
	`investor_id` int NOT NULL,
	`account_number_encrypted` varchar(255) NOT NULL,
	`account_number_masked` varchar(32) NOT NULL,
	`ifsc_code` varchar(16) NOT NULL,
	`bank_name` varchar(128) NOT NULL,
	`account_type` enum('SAVINGS','CURRENT','NRE','NRO') NOT NULL DEFAULT 'SAVINGS',
	`penny_drop_status` enum('PENDING','VERIFIED','FAILED','MISMATCH') NOT NULL DEFAULT 'PENDING',
	`penny_drop_name_match_score` decimal(5,2),
	`is_primary` boolean NOT NULL DEFAULT true,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `bank_accounts_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `compliance_alerts` (
	`id` int AUTO_INCREMENT NOT NULL,
	`alert_type` enum('RISK_MISMATCH','CHURN_SWITCH_UNDER_12M','REDEMPTION_POST_BANK_CHANGE','AML_HIGH_VALUE','PARTNER_REGISTRATION_LAPSE','CHANNEL_CONFLICT_ATTEMPT') NOT NULL,
	`severity` enum('LOW','MEDIUM','HIGH','CRITICAL') NOT NULL,
	`investor_id` int,
	`partner_id` int,
	`order_id` int,
	`details_json` json NOT NULL,
	`reviewed_by_user_id` int,
	`resolution_note` text,
	`status` enum('OPEN','INVESTIGATING','RESOLVED','REPORTED_TO_PO') NOT NULL DEFAULT 'OPEN',
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `compliance_alerts_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `dpdp_consent_store` (
	`id` int AUTO_INCREMENT NOT NULL,
	`user_id` int NOT NULL,
	`purpose` varchar(128) NOT NULL,
	`consent_given` boolean NOT NULL,
	`version` varchar(16) NOT NULL,
	`ip_address` varchar(45),
	`user_agent` text,
	`withdrawn_at` timestamp,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `dpdp_consent_store_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `family_groups` (
	`id` int AUTO_INCREMENT NOT NULL,
	`primary_investor_id` int NOT NULL,
	`group_name` varchar(100) NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `family_groups_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `folios` (
	`id` int AUTO_INCREMENT NOT NULL,
	`folio_number` varchar(64) NOT NULL,
	`amc_id` int NOT NULL,
	`investor_id` int NOT NULL,
	`partner_id` int,
	`holding_mode` enum('SINGLE','JOINT','ANYONE_SURVIVOR') NOT NULL DEFAULT 'SINGLE',
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `folios_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `holdings` (
	`id` int AUTO_INCREMENT NOT NULL,
	`folio_id` int NOT NULL,
	`scheme_id` int NOT NULL,
	`investor_id` int NOT NULL,
	`units` decimal(18,4) NOT NULL DEFAULT '0.0000',
	`current_value` decimal(14,2) NOT NULL DEFAULT '0.00',
	`invested_value` decimal(14,2) NOT NULL DEFAULT '0.00',
	`xirr` decimal(6,2),
	`last_nav` decimal(12,4),
	`last_synced_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `holdings_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `immutable_audit_logs` (
	`id` int AUTO_INCREMENT NOT NULL,
	`actor_user_id` int NOT NULL,
	`actor_role` varchar(32) NOT NULL,
	`action` varchar(64) NOT NULL,
	`entity_name` varchar(64) NOT NULL,
	`entity_id` varchar(64) NOT NULL,
	`ip_address` varchar(45),
	`user_agent` text,
	`state_hash` varchar(128) NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `immutable_audit_logs_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `investment_goals` (
	`id` int AUTO_INCREMENT NOT NULL,
	`investor_id` int NOT NULL,
	`name` varchar(60) NOT NULL,
	`kind` varchar(40) NOT NULL,
	`target_today` decimal(14,2) NOT NULL,
	`years` int NOT NULL,
	`inflation_pct` decimal(5,2) NOT NULL,
	`return_pct` decimal(5,2) NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `investment_goals_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `investor_profiles` (
	`id` int AUTO_INCREMENT NOT NULL,
	`user_id` int NOT NULL,
	`family_group_id` int,
	`channel_tag` varchar(64) NOT NULL DEFAULT 'SURGAM_DIRECT',
	`partner_id` int,
	`pan_number_encrypted` varchar(255) NOT NULL,
	`pan_number_masked` varchar(16) NOT NULL,
	`kra_status` enum('VALIDATED','REGISTERED','ON_HOLD','REJECTED','NOT_CHECKED') NOT NULL DEFAULT 'NOT_CHECKED',
	`date_of_birth` timestamp,
	`gender` enum('MALE','FEMALE','OTHER'),
	`tax_status` enum('RESIDENT_INDIVIDUAL','NRI','HUF','MINOR') NOT NULL DEFAULT 'RESIDENT_INDIVIDUAL',
	`pep_flag` boolean NOT NULL DEFAULT false,
	`vulnerable_flag` boolean NOT NULL DEFAULT false,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `investor_profiles_id` PRIMARY KEY(`id`),
	CONSTRAINT `investor_profiles_user_id_unique` UNIQUE(`user_id`)
);
--> statement-breakpoint
CREATE TABLE `mandates` (
	`id` int AUTO_INCREMENT NOT NULL,
	`investor_id` int NOT NULL,
	`bank_account_id` int NOT NULL,
	`mandate_type` enum('UPI_AUTOPAY','E_NACH') NOT NULL,
	`umrn` varchar(64),
	`max_amount` decimal(12,2) NOT NULL,
	`start_date` timestamp NOT NULL,
	`end_date` timestamp,
	`status` enum('PENDING','ACTIVE','PAUSED','REJECTED','CANCELLED') NOT NULL DEFAULT 'PENDING',
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `mandates_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `nav_history` (
	`id` int AUTO_INCREMENT NOT NULL,
	`scheme_id` int NOT NULL,
	`nav_date` timestamp NOT NULL,
	`nav_value` decimal(12,4) NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `nav_history_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `nominees` (
	`id` int AUTO_INCREMENT NOT NULL,
	`investor_id` int NOT NULL,
	`name` varchar(255) NOT NULL,
	`relationship` varchar(64) NOT NULL,
	`date_of_birth` timestamp NOT NULL,
	`allocation_pct` decimal(5,2) NOT NULL,
	`is_minor` boolean NOT NULL DEFAULT false,
	`guardian_name` varchar(255),
	`guardian_pan_masked` varchar(16),
	`opt_out_signed` boolean NOT NULL DEFAULT false,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `nominees_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `orders` (
	`id` int AUTO_INCREMENT NOT NULL,
	`order_number` varchar(64) NOT NULL,
	`exchange_ref_id` varchar(64),
	`investor_id` int NOT NULL,
	`partner_id` int,
	`folio_id` int,
	`scheme_id` int NOT NULL,
	`order_type` enum('PURCHASE','SIP','REDEMPTION','SWITCH','STP','SWP','CANCELLATION') NOT NULL,
	`amount` decimal(14,2),
	`units` decimal(18,4),
	`approval_status` enum('PENDING_APPROVAL','APPROVED','REJECTED','EXPIRED') NOT NULL DEFAULT 'PENDING_APPROVAL',
	`approved_at` timestamp,
	`approval_channel` enum('WHATSAPP_OTP','SMS_OTP','APP_BIOMETRIC'),
	`suitability_status` enum('PASSED','OVERRIDDEN_WITH_CONSENT','BLOCKED') NOT NULL,
	`exchange_status` enum('QUEUED','SUBMITTED','ACCEPTED','REJECTED','ALLOTTED','FAILED') NOT NULL DEFAULT 'QUEUED',
	`rejection_reason` text,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `orders_id` PRIMARY KEY(`id`),
	CONSTRAINT `orders_order_number_unique` UNIQUE(`order_number`)
);
--> statement-breakpoint
CREATE TABLE `partner_payout_statements` (
	`id` int AUTO_INCREMENT NOT NULL,
	`partner_id` int NOT NULL,
	`period_month` varchar(7) NOT NULL,
	`gross_brokerage` decimal(14,2) NOT NULL,
	`partner_share_pct` decimal(5,2) NOT NULL,
	`calculated_payout` decimal(14,2) NOT NULL,
	`platform_fee_deduction` decimal(10,2) DEFAULT '0.00',
	`tds_deducted` decimal(10,2) NOT NULL,
	`gst_amount` decimal(10,2) DEFAULT '0.00',
	`clawback_adjustments` decimal(10,2) DEFAULT '0.00',
	`net_disbursed` decimal(14,2) NOT NULL,
	`disbursement_bank_ref` varchar(64),
	`status` enum('CALCULATED','DISPUTED','CHECKED','DISBURSED') NOT NULL DEFAULT 'CALCULATED',
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `partner_payout_statements_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `partner_profiles` (
	`id` int AUTO_INCREMENT NOT NULL,
	`user_id` int NOT NULL,
	`partner_code` varchar(32) NOT NULL,
	`business_name` varchar(255) NOT NULL,
	`arn` varchar(32) NOT NULL,
	`arn_expiry_date` timestamp NOT NULL,
	`euin` varchar(32) NOT NULL,
	`nism_number` varchar(64) NOT NULL,
	`nism_expiry_date` timestamp NOT NULL,
	`model_type` enum('MODEL_A','MODEL_B') NOT NULL DEFAULT 'MODEL_A',
	`revenue_share_pct` decimal(5,2) DEFAULT '80.00',
	`platform_fee_monthly` decimal(10,2) DEFAULT '0.00',
	`founding_partner` boolean NOT NULL DEFAULT false,
	`compliance_status` enum('PENDING','APPROVED','SUSPENDED','TERMINATED') NOT NULL DEFAULT 'PENDING',
	`compliance_approved_at` timestamp,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `partner_profiles_id` PRIMARY KEY(`id`),
	CONSTRAINT `partner_profiles_user_id_unique` UNIQUE(`user_id`),
	CONSTRAINT `partner_profiles_partner_code_unique` UNIQUE(`partner_code`),
	CONSTRAINT `partner_profiles_arn_unique` UNIQUE(`arn`)
);
--> statement-breakpoint
CREATE TABLE `recurring_plans` (
	`id` int AUTO_INCREMENT NOT NULL,
	`plan_type` enum('SIP','STP','SWP') NOT NULL,
	`investor_id` int NOT NULL,
	`partner_id` int,
	`folio_id` int,
	`scheme_id` int NOT NULL,
	`target_scheme_id` int,
	`mandate_id` int,
	`frequency` enum('MONTHLY','QUARTERLY') NOT NULL DEFAULT 'MONTHLY',
	`execution_day` int NOT NULL,
	`amount` decimal(12,2) NOT NULL,
	`step_up_pct` decimal(5,2) DEFAULT '0.00',
	`step_up_frequency_months` int DEFAULT 12,
	`next_run_date` timestamp NOT NULL,
	`status` enum('ACTIVE','PAUSED','STOPPED') NOT NULL DEFAULT 'ACTIVE',
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `recurring_plans_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `risk_profiles` (
	`id` int AUTO_INCREMENT NOT NULL,
	`investor_id` int NOT NULL,
	`score` int NOT NULL,
	`tier` enum('CONSERVATIVE','MODERATE','GROWTH','AGGRESSIVE') NOT NULL,
	`responses_json` json NOT NULL,
	`version` int NOT NULL DEFAULT 1,
	`expires_at` timestamp NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `risk_profiles_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `schemes` (
	`id` int AUTO_INCREMENT NOT NULL,
	`amc_id` int NOT NULL,
	`amfi_code` varchar(32) NOT NULL,
	`isin` varchar(32) NOT NULL,
	`scheme_name` varchar(255) NOT NULL,
	`category` enum('EQUITY','DEBT','HYBRID','SOLUTION','OTHER') NOT NULL,
	`sub_category` varchar(64) NOT NULL,
	`plan_type` enum('REGULAR') NOT NULL DEFAULT 'REGULAR',
	`option_type` enum('GROWTH','IDCW_PAYOUT','IDCW_REINVESTMENT') NOT NULL,
	`riskometer_level` int NOT NULL,
	`min_lumpsum_amount` decimal(12,2) NOT NULL,
	`min_sip_amount` decimal(12,2) NOT NULL,
	`cutoff_time` varchar(8) NOT NULL DEFAULT '14:00',
	`exit_load_json` json,
	`active` boolean NOT NULL DEFAULT true,
	CONSTRAINT `schemes_id` PRIMARY KEY(`id`),
	CONSTRAINT `schemes_amfi_code_unique` UNIQUE(`amfi_code`)
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` int AUTO_INCREMENT NOT NULL,
	`open_id` varchar(64),
	`mobile` varchar(15) NOT NULL,
	`email` varchar(320),
	`name` varchar(255),
	`role` enum('INVESTOR','PARTNER_MFD','PARTNER_STAFF','SURGAM_RM','OPS_EXECUTIVE','COMPLIANCE_OFFICER','PRINCIPAL_OFFICER','FINANCE_CONTROLLER','PLATFORM_ADMIN') NOT NULL DEFAULT 'INVESTOR',
	`status` enum('ACTIVE','SUSPENDED','BLOCKED') NOT NULL DEFAULT 'ACTIVE',
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	`last_signed_in` timestamp,
	CONSTRAINT `users_id` PRIMARY KEY(`id`),
	CONSTRAINT `users_open_id_unique` UNIQUE(`open_id`),
	CONSTRAINT `users_mobile_unique` UNIQUE(`mobile`),
	CONSTRAINT `users_email_unique` UNIQUE(`email`)
);
