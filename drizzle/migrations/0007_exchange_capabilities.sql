ALTER TABLE `bank_accounts` ADD `exchange_synced_at` timestamp;--> statement-breakpoint
ALTER TABLE `orders` ADD `auth_url` varchar(512);