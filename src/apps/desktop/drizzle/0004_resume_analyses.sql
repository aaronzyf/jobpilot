CREATE TABLE `resume_analyses` (
	`candidate_id` text PRIMARY KEY NOT NULL,
	`document_id` text NOT NULL,
	`file_name` text NOT NULL,
	`mime` text DEFAULT '' NOT NULL,
	`size_bytes` integer DEFAULT 0 NOT NULL,
	`page_count` integer DEFAULT 0 NOT NULL,
	`char_count` integer DEFAULT 0 NOT NULL,
	`parser` text DEFAULT '' NOT NULL,
	`model` text,
	`summary` text DEFAULT '' NOT NULL,
	`quality` text NOT NULL,
	`facts` text NOT NULL,
	`skills` text NOT NULL,
	`directions` text NOT NULL,
	`extracted_at` text NOT NULL,
	`synced_at` integer NOT NULL,
	FOREIGN KEY (`candidate_id`) REFERENCES `candidates`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_resume_analyses_doc` ON `resume_analyses` (`document_id`);
