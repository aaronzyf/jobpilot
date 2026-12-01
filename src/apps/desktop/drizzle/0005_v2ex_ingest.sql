-- 采集链路所需的最小改动：游标、去重键、原文表。
-- 三处都是「抓一次就要用」的，不能只存在内存里：进程重启后游标丢了就会重复抓，
-- 去重键丢了就会写重复行，原文表丢了抽取规则改了就再也回不去。

ALTER TABLE `sources` ADD `cursor` text;
--> statement-breakpoint

CREATE TABLE `raw_posts` (
	`source_id` text NOT NULL,
	`external_id` text NOT NULL,
	`url` text DEFAULT '' NOT NULL,
	`title` text DEFAULT '' NOT NULL,
	`body` text DEFAULT '' NOT NULL,
	`fetched_at` integer NOT NULL,
	`extracted_at` integer,
	PRIMARY KEY(`source_id`, `external_id`),
	FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint

CREATE UNIQUE INDEX `idx_jobs_source_external` ON `jobs` (`source_id`,`external_id`);
