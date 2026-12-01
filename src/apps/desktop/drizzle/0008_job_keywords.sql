CREATE TABLE `job_keywords` (
	`job_id` text NOT NULL,
	`word` text NOT NULL,
	`source_id` text NOT NULL,
	`fetched_at` integer NOT NULL,
	PRIMARY KEY(`job_id`, `word`),
	FOREIGN KEY (`job_id`) REFERENCES `jobs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_job_keywords_word` ON `job_keywords` (`word`);--> statement-breakpoint
CREATE INDEX `idx_job_keywords_source` ON `job_keywords` (`source_id`);--> statement-breakpoint
CREATE TABLE `keyword_stats` (
	`word` text NOT NULL,
	`source_id` text NOT NULL,
	`runs` integer DEFAULT 0 NOT NULL,
	`returned` integer DEFAULT 0 NOT NULL,
	`titled` integer DEFAULT 0 NOT NULL,
	`cursor` text,
	`last_used_at` integer,
	PRIMARY KEY(`word`, `source_id`)
);
