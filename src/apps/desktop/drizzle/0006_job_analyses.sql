CREATE TABLE `job_analyses` (
	`job_id` text PRIMARY KEY NOT NULL,
	`status` text NOT NULL,
	`engine` text DEFAULT '' NOT NULL,
	`result` text,
	`error` text,
	`queued_at` integer NOT NULL,
	`started_at` integer,
	`finished_at` integer,
	FOREIGN KEY (`job_id`) REFERENCES `jobs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_job_analyses_status` ON `job_analyses` (`status`);
