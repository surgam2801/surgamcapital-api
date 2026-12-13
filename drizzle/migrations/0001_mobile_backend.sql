CREATE TABLE `benchmark_index_values` (
	`id` int AUTO_INCREMENT NOT NULL,
	`benchmark_code` varchar(64) NOT NULL,
	`value_on` date NOT NULL,
	`close_value` decimal(14,4) NOT NULL,
	CONSTRAINT `benchmark_index_values_id` PRIMARY KEY(`id`),
	CONSTRAINT `benchmark_index_values_uq` UNIQUE(`benchmark_code`,`value_on`)
);
--> statement-breakpoint
CREATE TABLE `callback_requests` (
	`id` int AUTO_INCREMENT NOT NULL,
	`reference` varchar(32) NOT NULL,
	`user_id` int,
	`mobile` varchar(15) NOT NULL,
	`topic` varchar(120) NOT NULL,
	`slot` varchar(120) NOT NULL,
	`status` enum('REQUESTED','ASSIGNED','DONE','CANCELLED') NOT NULL DEFAULT 'REQUESTED',
	`assigned_to_user_id` int,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `callback_requests_id` PRIMARY KEY(`id`),
	CONSTRAINT `callback_requests_reference_unique` UNIQUE(`reference`)
);
--> statement-breakpoint
CREATE TABLE `content_items` (
	`id` int AUTO_INCREMENT NOT NULL,
	`item_type` enum('ARTICLE','PAGE','ASSISTANT_TOPIC') NOT NULL,
	`slug` varchar(80) NOT NULL,
	`language` enum('en','hi','mr') NOT NULL DEFAULT 'en',
	`version` int NOT NULL DEFAULT 1,
	`title` varchar(255) NOT NULL,
	`summary` varchar(500),
	`icon_key` varchar(64),
	`body_json` json NOT NULL,
	`published_at` timestamp,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `content_items_id` PRIMARY KEY(`id`),
	CONSTRAINT `content_items_uq` UNIQUE(`item_type`,`slug`,`language`,`version`)
);
--> statement-breakpoint
CREATE TABLE `family_group_members` (
	`id` int AUTO_INCREMENT NOT NULL,
	`family_group_id` int NOT NULL,
	`investor_id` int NOT NULL,
	`display_name` varchar(100) NOT NULL,
	`relationship` varchar(64),
	`access_status` enum('INVITED','GRANTED','REVOKED') NOT NULL DEFAULT 'INVITED',
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `family_group_members_id` PRIMARY KEY(`id`),
	CONSTRAINT `family_group_members_uq` UNIQUE(`family_group_id`,`investor_id`)
);
--> statement-breakpoint
CREATE TABLE `goal_plan_lines` (
	`id` int AUTO_INCREMENT NOT NULL,
	`goal_id` int NOT NULL,
	`scheme_id` int NOT NULL,
	`share_pct` decimal(5,2) NOT NULL,
	`set_by_user_id` int,
	`valid_to` timestamp,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `goal_plan_lines_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `job_locks` (
	`name` varchar(64) NOT NULL,
	`locked_until` timestamp NOT NULL,
	CONSTRAINT `job_locks_name` PRIMARY KEY(`name`)
);
--> statement-breakpoint
CREATE TABLE `kyc_applications` (
	`id` int AUTO_INCREMENT NOT NULL,
	`reference` varchar(32) NOT NULL,
	`user_id` int NOT NULL,
	`status` enum('NOT_STARTED','OTP_SENT','SELFIE_REQUIRED','READY_TO_SUBMIT','UNDER_REVIEW','COMPLETED','REJECTED') NOT NULL DEFAULT 'NOT_STARTED',
	`pan_encrypted` varchar(255),
	`pan_masked` varchar(16),
	`pan_hash` varchar(64),
	`aadhaar_last4` varchar(4),
	`otp_sent_to` varchar(32),
	`otp_attempts` int NOT NULL DEFAULT 0,
	`provider_ref` varchar(128),
	`details_encrypted` text,
	`selfie_key` varchar(128),
	`selfie_sha256` varchar(64),
	`face_match_score` decimal(5,2),
	`rejection_reason` varchar(500),
	`submitted_at` timestamp,
	`decided_at` timestamp,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `kyc_applications_id` PRIMARY KEY(`id`),
	CONSTRAINT `kyc_applications_reference_unique` UNIQUE(`reference`),
	CONSTRAINT `kyc_applications_user_id_unique` UNIQUE(`user_id`),
	CONSTRAINT `kyc_applications_provider_ref_unique` UNIQUE(`provider_ref`)
);
--> statement-breakpoint
CREATE TABLE `kyc_status_history` (
	`id` int AUTO_INCREMENT NOT NULL,
	`application_id` int NOT NULL,
	`from_status` varchar(32),
	`to_status` varchar(32) NOT NULL,
	`reason` varchar(500),
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `kyc_status_history_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `order_baskets` (
	`id` int AUTO_INCREMENT NOT NULL,
	`reference` varchar(32) NOT NULL,
	`investor_id` int NOT NULL,
	`partner_id` int,
	`mode` enum('SIP','LUMPSUM','REDEMPTION') NOT NULL,
	`goal_id` int,
	`total_amount` decimal(14,2),
	`status` enum('PENDING','PROCESSING','SUCCESSFUL','FAILED') NOT NULL DEFAULT 'PENDING',
	`first_debit_on` date,
	`expected_payout_on` date,
	`otp_challenge_id` int NOT NULL,
	`idempotency_key` varchar(128) NOT NULL,
	`request_hash` varchar(64) NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `order_baskets_id` PRIMARY KEY(`id`),
	CONSTRAINT `order_baskets_reference_unique` UNIQUE(`reference`),
	CONSTRAINT `order_baskets_otp_challenge_id_unique` UNIQUE(`otp_challenge_id`),
	CONSTRAINT `order_baskets_idempotency_uq` UNIQUE(`investor_id`,`idempotency_key`)
);
--> statement-breakpoint
CREATE TABLE `otp_challenges` (
	`id` int AUTO_INCREMENT NOT NULL,
	`public_id` varchar(36) NOT NULL,
	`purpose` enum('REGISTRATION','LOGIN','PASSWORD_RESET','ORDER') NOT NULL,
	`user_id` int,
	`otp_hash` varchar(64) NOT NULL,
	`masked_destination` varchar(32) NOT NULL,
	`payload_encrypted` text,
	`context_hash` varchar(64),
	`attempts` int NOT NULL DEFAULT 0,
	`expires_at` timestamp NOT NULL,
	`consumed_at` timestamp,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `otp_challenges_id` PRIMARY KEY(`id`),
	CONSTRAINT `otp_challenges_public_id_unique` UNIQUE(`public_id`)
);
--> statement-breakpoint
CREATE TABLE `payments` (
	`id` int AUTO_INCREMENT NOT NULL,
	`reference` varchar(64) NOT NULL,
	`investor_id` int NOT NULL,
	`basket_id` int,
	`sip_instalment_id` int,
	`bank_account_id` int NOT NULL,
	`mandate_id` int,
	`method` enum('UPI','NET_BANKING','MANDATE') NOT NULL,
	`amount` decimal(14,2) NOT NULL,
	`status` enum('PENDING','SUCCESS','FAILED') NOT NULL DEFAULT 'PENDING',
	`provider_ref` varchar(128),
	`payment_url` varchar(1024),
	`failure_reason` varchar(500),
	`paid_at` timestamp,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `payments_id` PRIMARY KEY(`id`),
	CONSTRAINT `payments_reference_unique` UNIQUE(`reference`),
	CONSTRAINT `payments_basket_id_unique` UNIQUE(`basket_id`),
	CONSTRAINT `payments_sip_instalment_id_unique` UNIQUE(`sip_instalment_id`),
	CONSTRAINT `payments_provider_ref_unique` UNIQUE(`provider_ref`)
);
--> statement-breakpoint
CREATE TABLE `provider_events` (
	`id` int AUTO_INCREMENT NOT NULL,
	`provider` varchar(32) NOT NULL,
	`external_event_id` varchar(128) NOT NULL,
	`event_type` varchar(64) NOT NULL,
	`payload_encrypted` mediumtext NOT NULL,
	`processed_at` timestamp,
	`error` varchar(500),
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `provider_events_id` PRIMARY KEY(`id`),
	CONSTRAINT `provider_events_uq` UNIQUE(`provider`,`external_event_id`)
);
--> statement-breakpoint
CREATE TABLE `rate_limits` (
	`bucket` varchar(128) NOT NULL,
	`hits` int NOT NULL DEFAULT 0,
	`expires_at` timestamp NOT NULL,
	CONSTRAINT `rate_limits_bucket` PRIMARY KEY(`bucket`)
);
--> statement-breakpoint
CREATE TABLE `refresh_tokens` (
	`id` int AUTO_INCREMENT NOT NULL,
	`session_id` int NOT NULL,
	`token_hash` varchar(64) NOT NULL,
	`expires_at` timestamp NOT NULL,
	`used_at` timestamp,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `refresh_tokens_id` PRIMARY KEY(`id`),
	CONSTRAINT `refresh_tokens_token_hash_unique` UNIQUE(`token_hash`)
);
--> statement-breakpoint
CREATE TABLE `scheme_commission_rates` (
	`id` int AUTO_INCREMENT NOT NULL,
	`scheme_id` int NOT NULL,
	`trail_pct` decimal(6,3) NOT NULL,
	`effective_from` date NOT NULL,
	`effective_to` date,
	CONSTRAINT `scheme_commission_rates_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `scheme_recommendations` (
	`id` int AUTO_INCREMENT NOT NULL,
	`scheme_id` int NOT NULL,
	`partner_id` int,
	`note` varchar(500),
	`is_core_pick` boolean NOT NULL DEFAULT false,
	`sort_order` int NOT NULL DEFAULT 0,
	`valid_to` date,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `scheme_recommendations_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `scheme_returns` (
	`amfi_code` varchar(32) NOT NULL,
	`nav_date` date,
	`metrics_json` json NOT NULL,
	`updated_at` timestamp NOT NULL,
	CONSTRAINT `scheme_returns_amfi_code` PRIMARY KEY(`amfi_code`)
);
--> statement-breakpoint
CREATE TABLE `sip_instalments` (
	`id` int AUTO_INCREMENT NOT NULL,
	`plan_id` int NOT NULL,
	`investor_id` int NOT NULL,
	`order_number` varchar(64) NOT NULL,
	`instalment_no` int NOT NULL,
	`due_on` date NOT NULL,
	`amount` decimal(12,2) NOT NULL,
	`status` enum('DUE','PAID','SUBMITTED','ALLOTTED','FAILED','SKIPPED') NOT NULL DEFAULT 'DUE',
	`exchange_ref_id` varchar(64),
	`failure_reason` varchar(500),
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `sip_instalments_id` PRIMARY KEY(`id`),
	CONSTRAINT `sip_instalments_order_number_unique` UNIQUE(`order_number`),
	CONSTRAINT `sip_instalments_plan_due_uq` UNIQUE(`plan_id`,`due_on`)
);
--> statement-breakpoint
CREATE TABLE `support_conversations` (
	`id` int AUTO_INCREMENT NOT NULL,
	`user_id` int NOT NULL,
	`partner_id` int,
	`status` enum('OPEN','CLOSED') NOT NULL DEFAULT 'OPEN',
	`last_message_at` timestamp NOT NULL DEFAULT (now()),
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `support_conversations_id` PRIMARY KEY(`id`),
	CONSTRAINT `support_conversations_user_id_unique` UNIQUE(`user_id`)
);
--> statement-breakpoint
CREATE TABLE `support_messages` (
	`id` int AUTO_INCREMENT NOT NULL,
	`conversation_id` int NOT NULL,
	`sender_type` enum('INVESTOR','ADVISOR') NOT NULL,
	`sender_user_id` int,
	`body` text NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `support_messages_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `target_allocations` (
	`id` int AUTO_INCREMENT NOT NULL,
	`investor_id` int NOT NULL,
	`asset_class` varchar(32) NOT NULL,
	`target_pct` decimal(5,2) NOT NULL,
	`set_by_user_id` int,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `target_allocations_id` PRIMARY KEY(`id`),
	CONSTRAINT `target_allocations_investor_class_uq` UNIQUE(`investor_id`,`asset_class`)
);
--> statement-breakpoint
CREATE TABLE `transactions` (
	`id` int AUTO_INCREMENT NOT NULL,
	`investor_id` int NOT NULL,
	`folio_id` int NOT NULL,
	`scheme_id` int NOT NULL,
	`order_id` int,
	`sip_instalment_id` int,
	`goal_id` int,
	`type` enum('PURCHASE','SIP','REDEMPTION','SWITCH_IN','SWITCH_OUT') NOT NULL,
	`trade_date` date NOT NULL,
	`amount` decimal(14,2) NOT NULL,
	`units` decimal(18,4) NOT NULL,
	`nav` decimal(12,4) NOT NULL,
	`source` varchar(32) NOT NULL,
	`source_ref` varchar(128) NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `transactions_id` PRIMARY KEY(`id`),
	CONSTRAINT `transactions_source_uq` UNIQUE(`source`,`source_ref`)
);
--> statement-breakpoint
CREATE TABLE `user_credentials` (
	`id` int AUTO_INCREMENT NOT NULL,
	`user_id` int NOT NULL,
	`username` varchar(40) NOT NULL,
	`password_hash` varchar(255) NOT NULL,
	`password_changed_at` timestamp NOT NULL DEFAULT (now()),
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `user_credentials_id` PRIMARY KEY(`id`),
	CONSTRAINT `user_credentials_user_id_unique` UNIQUE(`user_id`),
	CONSTRAINT `user_credentials_username_unique` UNIQUE(`username`)
);
--> statement-breakpoint
CREATE TABLE `user_sessions` (
	`id` int AUTO_INCREMENT NOT NULL,
	`public_id` varchar(36) NOT NULL,
	`user_id` int NOT NULL,
	`ip_address` varchar(45),
	`user_agent` varchar(255),
	`expires_at` timestamp NOT NULL,
	`revoked_at` timestamp,
	`revoked_reason` varchar(32),
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `user_sessions_id` PRIMARY KEY(`id`),
	CONSTRAINT `user_sessions_public_id_unique` UNIQUE(`public_id`)
);
--> statement-breakpoint
CREATE TABLE `watchlist_items` (
	`id` int AUTO_INCREMENT NOT NULL,
	`user_id` int NOT NULL,
	`scheme_id` int NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `watchlist_items_id` PRIMARY KEY(`id`),
	CONSTRAINT `watchlist_items_user_scheme_uq` UNIQUE(`user_id`,`scheme_id`)
);
--> statement-breakpoint
ALTER TABLE `amcs` MODIFY COLUMN `rta_type` enum('CAMS','KFINTECH');--> statement-breakpoint
ALTER TABLE `holdings` MODIFY COLUMN `xirr` decimal(9,2);--> statement-breakpoint
ALTER TABLE `investor_profiles` MODIFY COLUMN `pan_number_encrypted` varchar(255);--> statement-breakpoint
ALTER TABLE `investor_profiles` MODIFY COLUMN `pan_number_masked` varchar(16);--> statement-breakpoint
ALTER TABLE `investor_profiles` MODIFY COLUMN `date_of_birth` date;--> statement-breakpoint
ALTER TABLE `nominees` MODIFY COLUMN `date_of_birth` date NOT NULL;--> statement-breakpoint
ALTER TABLE `orders` MODIFY COLUMN `suitability_status` enum('PASSED','OVERRIDDEN_WITH_CONSENT','BLOCKED','NOT_ASSESSED') NOT NULL;--> statement-breakpoint
ALTER TABLE `schemes` MODIFY COLUMN `isin` varchar(32);--> statement-breakpoint
ALTER TABLE `schemes` MODIFY COLUMN `riskometer_level` int;--> statement-breakpoint
ALTER TABLE `schemes` MODIFY COLUMN `min_lumpsum_amount` decimal(12,2);--> statement-breakpoint
ALTER TABLE `schemes` MODIFY COLUMN `min_sip_amount` decimal(12,2);--> statement-breakpoint
ALTER TABLE `bank_accounts` ADD `account_hash` varchar(64);--> statement-breakpoint
ALTER TABLE `holdings` ADD `average_nav` decimal(12,4);--> statement-breakpoint
ALTER TABLE `investment_goals` ADD `target_year` int;--> statement-breakpoint
ALTER TABLE `investment_goals` ADD `target_amount` decimal(14,2);--> statement-breakpoint
ALTER TABLE `investment_goals` ADD `required_monthly_sip` decimal(12,2);--> statement-breakpoint
ALTER TABLE `investor_profiles` ADD `pan_hash` varchar(64);--> statement-breakpoint
ALTER TABLE `investor_profiles` ADD `next_review_on` date;--> statement-breakpoint
ALTER TABLE `investor_profiles` ADD `nominee_opt_out_at` timestamp;--> statement-breakpoint
ALTER TABLE `mandates` ADD `provider_ref` varchar(128);--> statement-breakpoint
ALTER TABLE `mandates` ADD `authorisation_url` varchar(1024);--> statement-breakpoint
ALTER TABLE `nominees` ADD `removed_at` timestamp;--> statement-breakpoint
ALTER TABLE `orders` ADD `basket_id` int;--> statement-breakpoint
ALTER TABLE `orders` ADD `goal_id` int;--> statement-breakpoint
ALTER TABLE `orders` ADD `allotted_units` decimal(18,4);--> statement-breakpoint
ALTER TABLE `orders` ADD `allotted_nav` decimal(12,4);--> statement-breakpoint
ALTER TABLE `orders` ADD `allotted_amount` decimal(14,2);--> statement-breakpoint
ALTER TABLE `orders` ADD `allotted_on` date;--> statement-breakpoint
ALTER TABLE `partner_profiles` ADD `phone` varchar(15);--> statement-breakpoint
ALTER TABLE `recurring_plans` ADD `order_id` int;--> statement-breakpoint
ALTER TABLE `recurring_plans` ADD `goal_id` int;--> statement-breakpoint
ALTER TABLE `recurring_plans` ADD `start_date` date;--> statement-breakpoint
ALTER TABLE `recurring_plans` ADD `paused_until` date;--> statement-breakpoint
ALTER TABLE `recurring_plans` ADD `stopped_at` timestamp;--> statement-breakpoint
ALTER TABLE `recurring_plans` ADD `stop_reason` varchar(255);--> statement-breakpoint
ALTER TABLE `schemes` ADD `expense_ratio` decimal(6,3);--> statement-breakpoint
ALTER TABLE `schemes` ADD `aum_crore` decimal(14,2);--> statement-breakpoint
ALTER TABLE `schemes` ADD `benchmark_name` varchar(255);--> statement-breakpoint
ALTER TABLE `schemes` ADD `benchmark_code` varchar(64);--> statement-breakpoint
ALTER TABLE `schemes` ADD `fund_manager` varchar(255);--> statement-breakpoint
ALTER TABLE `schemes` ADD `inception_date` date;--> statement-breakpoint
ALTER TABLE `schemes` ADD `exit_load` varchar(500);--> statement-breakpoint
ALTER TABLE `schemes` ADD `investment_objective` text;--> statement-breakpoint
ALTER TABLE `schemes` ADD `details_source` varchar(64);--> statement-breakpoint
ALTER TABLE `schemes` ADD `details_updated_at` timestamp;--> statement-breakpoint
ALTER TABLE `schemes` ADD `purchase_allowed` boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `schemes` ADD `sip_allowed` boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `users` ADD `language` enum('en','hi','mr') DEFAULT 'en' NOT NULL;--> statement-breakpoint
ALTER TABLE `users` ADD `theme` enum('light','dark','rose') DEFAULT 'light' NOT NULL;--> statement-breakpoint
ALTER TABLE `bank_accounts` ADD CONSTRAINT `bank_accounts_investor_hash_uq` UNIQUE(`investor_id`,`account_hash`);--> statement-breakpoint
ALTER TABLE `folios` ADD CONSTRAINT `folios_amc_number_uq` UNIQUE(`amc_id`,`folio_number`);--> statement-breakpoint
ALTER TABLE `holdings` ADD CONSTRAINT `holdings_folio_scheme_uq` UNIQUE(`folio_id`,`scheme_id`);--> statement-breakpoint
ALTER TABLE `investor_profiles` ADD CONSTRAINT `investor_profiles_pan_hash_unique` UNIQUE(`pan_hash`);--> statement-breakpoint
ALTER TABLE `mandates` ADD CONSTRAINT `mandates_provider_ref_unique` UNIQUE(`provider_ref`);--> statement-breakpoint
CREATE INDEX `callback_requests_status_idx` ON `callback_requests` (`status`);--> statement-breakpoint
CREATE INDEX `family_group_members_investor_idx` ON `family_group_members` (`investor_id`);--> statement-breakpoint
CREATE INDEX `goal_plan_lines_goal_idx` ON `goal_plan_lines` (`goal_id`);--> statement-breakpoint
CREATE INDEX `kyc_applications_status_idx` ON `kyc_applications` (`status`);--> statement-breakpoint
CREATE INDEX `kyc_status_history_application_idx` ON `kyc_status_history` (`application_id`);--> statement-breakpoint
CREATE INDEX `order_baskets_investor_status_idx` ON `order_baskets` (`investor_id`,`status`);--> statement-breakpoint
CREATE INDEX `otp_challenges_user_idx` ON `otp_challenges` (`user_id`,`purpose`);--> statement-breakpoint
CREATE INDEX `otp_challenges_expiry_idx` ON `otp_challenges` (`expires_at`);--> statement-breakpoint
CREATE INDEX `payments_status_idx` ON `payments` (`status`);--> statement-breakpoint
CREATE INDEX `rate_limits_expiry_idx` ON `rate_limits` (`expires_at`);--> statement-breakpoint
CREATE INDEX `refresh_tokens_session_idx` ON `refresh_tokens` (`session_id`);--> statement-breakpoint
CREATE INDEX `scheme_commission_rates_scheme_idx` ON `scheme_commission_rates` (`scheme_id`);--> statement-breakpoint
CREATE INDEX `scheme_recommendations_scheme_idx` ON `scheme_recommendations` (`scheme_id`);--> statement-breakpoint
CREATE INDEX `sip_instalments_status_idx` ON `sip_instalments` (`status`);--> statement-breakpoint
CREATE INDEX `support_messages_conversation_idx` ON `support_messages` (`conversation_id`);--> statement-breakpoint
CREATE INDEX `transactions_investor_date_idx` ON `transactions` (`investor_id`,`trade_date`);--> statement-breakpoint
CREATE INDEX `user_sessions_user_idx` ON `user_sessions` (`user_id`);--> statement-breakpoint
CREATE INDEX `folios_investor_idx` ON `folios` (`investor_id`);--> statement-breakpoint
CREATE INDEX `holdings_investor_idx` ON `holdings` (`investor_id`);--> statement-breakpoint
CREATE INDEX `investment_goals_investor_idx` ON `investment_goals` (`investor_id`);--> statement-breakpoint
CREATE INDEX `mandates_investor_idx` ON `mandates` (`investor_id`);--> statement-breakpoint
CREATE INDEX `nominees_investor_idx` ON `nominees` (`investor_id`);--> statement-breakpoint
CREATE INDEX `orders_basket_idx` ON `orders` (`basket_id`);--> statement-breakpoint
CREATE INDEX `orders_investor_idx` ON `orders` (`investor_id`);--> statement-breakpoint
CREATE INDEX `orders_exchange_status_idx` ON `orders` (`exchange_status`);--> statement-breakpoint
CREATE INDEX `recurring_plans_investor_idx` ON `recurring_plans` (`investor_id`);--> statement-breakpoint
CREATE INDEX `recurring_plans_due_idx` ON `recurring_plans` (`status`,`next_run_date`);