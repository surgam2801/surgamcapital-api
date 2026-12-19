CREATE TABLE `risk_answer_options` (
	`id` int AUTO_INCREMENT NOT NULL,
	`question_id` int NOT NULL,
	`number` int NOT NULL,
	`points` int NOT NULL,
	`text_en` varchar(255) NOT NULL,
	`text_hi` varchar(255),
	`text_mr` varchar(255),
	CONSTRAINT `risk_answer_options_id` PRIMARY KEY(`id`),
	CONSTRAINT `risk_answer_options_number_idx` UNIQUE(`question_id`,`number`)
);
--> statement-breakpoint
CREATE TABLE `risk_model_portfolios` (
	`id` int AUTO_INCREMENT NOT NULL,
	`version` int NOT NULL,
	`tier` enum('CONSERVATIVE','MODERATE','MODERATELY_AGGRESSIVE','AGGRESSIVE') NOT NULL,
	`from_years` int NOT NULL,
	`to_years` int,
	`portfolio` enum('SHORT_TERM_GOAL','RETIREE','GROWTH_LITE','GROWTH') NOT NULL,
	CONSTRAINT `risk_model_portfolios_id` PRIMARY KEY(`id`),
	CONSTRAINT `risk_model_portfolios_band_idx` UNIQUE(`version`,`tier`,`from_years`)
);
--> statement-breakpoint
CREATE TABLE `risk_questionnaires` (
	`id` int AUTO_INCREMENT NOT NULL,
	`version` int NOT NULL,
	`status` enum('DRAFT','ACTIVE','RETIRED') NOT NULL DEFAULT 'DRAFT',
	`valid_months` int NOT NULL,
	`note` varchar(255),
	`approved_by` varchar(255),
	`activated_at` timestamp,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `risk_questionnaires_id` PRIMARY KEY(`id`),
	CONSTRAINT `risk_questionnaires_version_idx` UNIQUE(`version`)
);
--> statement-breakpoint
CREATE TABLE `risk_questions` (
	`id` int AUTO_INCREMENT NOT NULL,
	`version` int NOT NULL,
	`code` varchar(32) NOT NULL,
	`section` enum('CAPACITY','TOLERANCE') NOT NULL,
	`position` int NOT NULL,
	`text_en` varchar(500) NOT NULL,
	`text_hi` varchar(500),
	`text_mr` varchar(500),
	CONSTRAINT `risk_questions_id` PRIMARY KEY(`id`),
	CONSTRAINT `risk_questions_code_idx` UNIQUE(`version`,`code`)
);
--> statement-breakpoint
CREATE TABLE `risk_tier_bands` (
	`id` int AUTO_INCREMENT NOT NULL,
	`version` int NOT NULL,
	`tier` enum('CONSERVATIVE','MODERATE','MODERATELY_AGGRESSIVE','AGGRESSIVE') NOT NULL,
	`min_score` int NOT NULL,
	`max_score` int NOT NULL,
	CONSTRAINT `risk_tier_bands_id` PRIMARY KEY(`id`),
	CONSTRAINT `risk_tier_bands_tier_idx` UNIQUE(`version`,`tier`)
);
