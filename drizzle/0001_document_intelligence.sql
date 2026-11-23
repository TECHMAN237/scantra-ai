CREATE TABLE `document_analyses` (
	`id` text PRIMARY KEY NOT NULL,
	`document_id` text NOT NULL,
	`subject` text DEFAULT '' NOT NULL,
	`outline_json` text DEFAULT '[]' NOT NULL,
	`proposal_json` text DEFAULT '[]' NOT NULL,
	`overall_confidence` text DEFAULT 'low' NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`input_hash` text NOT NULL,
	`model` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`document_id`) REFERENCES `notes_documents`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `document_analyses_document_idx` ON `document_analyses` (`document_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `document_gaps` (
	`id` text PRIMARY KEY NOT NULL,
	`document_id` text NOT NULL,
	`after_page_id` text,
	`before_page_id` text,
	`severity` text DEFAULT 'possible' NOT NULL,
	`description` text NOT NULL,
	`evidence` text DEFAULT '' NOT NULL,
	`suspected_topic` text,
	`status` text DEFAULT 'open' NOT NULL,
	`suggestion_json` text,
	`input_hash` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`document_id`) REFERENCES `notes_documents`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `document_gaps_document_idx` ON `document_gaps` (`document_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `document_pages` ADD `position_locked` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `document_pages` ADD `analysis_json` text;--> statement-breakpoint
ALTER TABLE `document_versions` ADD `format` text DEFAULT 'pdf' NOT NULL;--> statement-breakpoint
ALTER TABLE `processing_jobs` ADD `kind` text DEFAULT 'extract-page' NOT NULL;--> statement-breakpoint
ALTER TABLE `processing_jobs` ADD `stage` text DEFAULT 'queued' NOT NULL;