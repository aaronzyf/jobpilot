ALTER TABLE `sources` ADD `cooldown_until` integer;--> statement-breakpoint
ALTER TABLE `sources` ADD `cooldown_reason` text;--> statement-breakpoint
ALTER TABLE `sources` ADD `fail_streak` integer DEFAULT 0 NOT NULL;
