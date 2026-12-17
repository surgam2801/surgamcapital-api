CREATE TABLE `bse_requests` (
	`id` int AUTO_INCREMENT NOT NULL,
	`correlation_id` varchar(40) NOT NULL,
	`service` varchar(32) NOT NULL,
	`operation` varchar(64) NOT NULL,
	`reference` varchar(64),
	`url` varchar(255) NOT NULL,
	`status` enum('SENT','OK','FAILED','UNKNOWN') NOT NULL DEFAULT 'SENT',
	`http_status` int,
	`request_encrypted` text NOT NULL,
	`response_encrypted` text,
	`error` varchar(255),
	`duration_ms` int,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`completed_at` timestamp,
	CONSTRAINT `bse_requests_id` PRIMARY KEY(`id`),
	CONSTRAINT `bse_requests_correlation_id_unique` UNIQUE(`correlation_id`)
);
--> statement-breakpoint
CREATE INDEX `bse_requests_reference_idx` ON `bse_requests` (`reference`);--> statement-breakpoint
CREATE INDEX `bse_requests_status_idx` ON `bse_requests` (`status`);