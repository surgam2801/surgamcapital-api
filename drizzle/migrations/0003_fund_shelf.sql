CREATE TABLE `fund_facts` (
	`amfi_code` varchar(32) NOT NULL,
	`facts_json` json NOT NULL,
	`source_name` varchar(255) NOT NULL,
	`as_of` date NOT NULL,
	CONSTRAINT `fund_facts_amfi_code` PRIMARY KEY(`amfi_code`)
);
--> statement-breakpoint
CREATE TABLE `fund_scores` (
	`id` int AUTO_INCREMENT NOT NULL,
	`review_id` int NOT NULL,
	`amfi_code` varchar(32),
	`fund_name` varchar(255) NOT NULL,
	`category` varchar(64) NOT NULL,
	`model` enum('EQUITY','DEBT') NOT NULL,
	`measures_json` json NOT NULL,
	`percentiles_json` json NOT NULL,
	`failures_json` json NOT NULL,
	`score` decimal(5,2),
	`category_rank` int,
	`on_shelf` boolean NOT NULL DEFAULT false,
	CONSTRAINT `fund_scores_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `shelf_reviews` (
	`id` int AUTO_INCREMENT NOT NULL,
	`source_name` varchar(255) NOT NULL,
	`status` enum('DRAFT','APPROVED') NOT NULL DEFAULT 'DRAFT',
	`approved_by` varchar(255),
	`approved_at` timestamp,
	`valid_to` date,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `shelf_reviews_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `fund_scores_review_idx` ON `fund_scores` (`review_id`);