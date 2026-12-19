ALTER TABLE `risk_profiles` MODIFY COLUMN `tier` enum('CONSERVATIVE','MODERATE','MODERATELY_AGGRESSIVE','AGGRESSIVE') NOT NULL;--> statement-breakpoint
ALTER TABLE `risk_profiles` ADD `capacity_score` int NOT NULL;--> statement-breakpoint
ALTER TABLE `risk_profiles` ADD `tolerance_score` int NOT NULL;--> statement-breakpoint
CREATE INDEX `risk_profiles_investor_idx` ON `risk_profiles` (`investor_id`);