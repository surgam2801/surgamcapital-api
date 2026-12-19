CREATE TABLE `fund_scoring_categories` (
	`id` int AUTO_INCREMENT NOT NULL,
	`version` int NOT NULL,
	`category` varchar(64) NOT NULL,
	`model` enum('EQUITY','DEBT') NOT NULL,
	`benchmark_json` json,
	CONSTRAINT `fund_scoring_categories_id` PRIMARY KEY(`id`),
	CONSTRAINT `fund_scoring_categories_category_idx` UNIQUE(`version`,`category`)
);
--> statement-breakpoint
CREATE TABLE `fund_scoring_factors` (
	`id` int AUTO_INCREMENT NOT NULL,
	`version` int NOT NULL,
	`model` enum('EQUITY','DEBT') NOT NULL,
	`measure` varchar(32) NOT NULL,
	`weight` int NOT NULL,
	`lower_is_better` boolean NOT NULL DEFAULT false,
	CONSTRAINT `fund_scoring_factors_id` PRIMARY KEY(`id`),
	CONSTRAINT `fund_scoring_factors_measure_idx` UNIQUE(`version`,`model`,`measure`)
);
--> statement-breakpoint
CREATE TABLE `fund_scoring_filters` (
	`id` int AUTO_INCREMENT NOT NULL,
	`version` int NOT NULL,
	`model` enum('EQUITY','DEBT') NOT NULL,
	`measure` varchar(32) NOT NULL,
	`min_value` decimal(12,2) NOT NULL,
	CONSTRAINT `fund_scoring_filters_id` PRIMARY KEY(`id`),
	CONSTRAINT `fund_scoring_filters_measure_idx` UNIQUE(`version`,`model`,`measure`)
);
--> statement-breakpoint
CREATE TABLE `fund_scoring_indices` (
	`id` int AUTO_INCREMENT NOT NULL,
	`version` int NOT NULL,
	`code` varchar(32) NOT NULL,
	`stand_in_amfi_code` varchar(32) NOT NULL,
	`stand_in_name` varchar(255) NOT NULL,
	CONSTRAINT `fund_scoring_indices_id` PRIMARY KEY(`id`),
	CONSTRAINT `fund_scoring_indices_code_idx` UNIQUE(`version`,`code`)
);
--> statement-breakpoint
CREATE TABLE `fund_scoring_versions` (
	`id` int AUTO_INCREMENT NOT NULL,
	`version` int NOT NULL,
	`status` enum('DRAFT','ACTIVE','RETIRED') NOT NULL DEFAULT 'DRAFT',
	`min_coverage` int NOT NULL,
	`shelf_size` int NOT NULL,
	`min_shelf_score` int,
	`cheapest_ter_pct` int,
	`shelf_valid_months` int NOT NULL,
	`facts_max_age_days` int NOT NULL,
	`risk_free_amfi_code` varchar(32) NOT NULL,
	`note` varchar(255),
	`approved_by` varchar(255),
	`activated_at` timestamp,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `fund_scoring_versions_id` PRIMARY KEY(`id`),
	CONSTRAINT `fund_scoring_versions_version_idx` UNIQUE(`version`)
);
--> statement-breakpoint
ALTER TABLE `shelf_reviews` ADD `rules_version` int;