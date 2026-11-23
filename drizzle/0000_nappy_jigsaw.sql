CREATE TABLE `ai_provider_settings` (
	`provider` text PRIMARY KEY NOT NULL,
	`encrypted_key` text,
	`key_hint` text,
	`model` text,
	`is_active` integer DEFAULT false NOT NULL,
	`last_test_ok` integer,
	`last_test_message` text,
	`last_tested_at` integer,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `app_settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value_json` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `document_pages` (
	`id` text PRIMARY KEY NOT NULL,
	`document_id` text NOT NULL,
	`position` integer NOT NULL,
	`original_file_name` text NOT NULL,
	`stored_path` text NOT NULL,
	`thumb_path` text NOT NULL,
	`mime` text NOT NULL,
	`size` integer NOT NULL,
	`width` integer NOT NULL,
	`height` integer NOT NULL,
	`rotation` integer DEFAULT 0 NOT NULL,
	`sha256` text NOT NULL,
	`phash` text NOT NULL,
	`status` text DEFAULT 'imported' NOT NULL,
	`content` text,
	`extracted_content` text,
	`error` text,
	`duplicate_of_page_id` text,
	`duplicate_kind` text,
	`source_page_number` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`document_id`) REFERENCES `notes_documents`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `document_pages_document_idx` ON `document_pages` (`document_id`,`position`);--> statement-breakpoint
CREATE TABLE `document_versions` (
	`id` text PRIMARY KEY NOT NULL,
	`document_id` text NOT NULL,
	`version_number` integer NOT NULL,
	`page_count` integer NOT NULL,
	`settings_json` text NOT NULL,
	`options_json` text NOT NULL,
	`pdf_path` text NOT NULL,
	`content_path` text NOT NULL,
	`size` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`document_id`) REFERENCES `notes_documents`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `document_versions_number_idx` ON `document_versions` (`document_id`,`version_number`);--> statement-breakpoint
CREATE TABLE `exports` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`type` text NOT NULL,
	`module` text NOT NULL,
	`source_id` text NOT NULL,
	`source_label` text NOT NULL,
	`path` text NOT NULL,
	`size` integer NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `exports_created_idx` ON `exports` (`created_at`);--> statement-breakpoint
CREATE TABLE `extraction_records` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`form_document_id` text,
	`source` text NOT NULL,
	`values_json` text NOT NULL,
	`meta_json` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`form_document_id`) REFERENCES `form_documents`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `extraction_records_project_idx` ON `extraction_records` (`project_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `extraction_records_form_idx` ON `extraction_records` (`form_document_id`);--> statement-breakpoint
CREATE TABLE `form_documents` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`original_file_name` text NOT NULL,
	`size` integer NOT NULL,
	`sha256` text NOT NULL,
	`status` text DEFAULT 'imported' NOT NULL,
	`error` text,
	`duplicate_of_form_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `form_documents_project_idx` ON `form_documents` (`project_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `form_pages` (
	`id` text PRIMARY KEY NOT NULL,
	`form_id` text NOT NULL,
	`position` integer NOT NULL,
	`stored_path` text NOT NULL,
	`thumb_path` text NOT NULL,
	`mime` text NOT NULL,
	`width` integer NOT NULL,
	`height` integer NOT NULL,
	FOREIGN KEY (`form_id`) REFERENCES `form_documents`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `form_pages_form_idx` ON `form_pages` (`form_id`,`position`);--> statement-breakpoint
CREATE TABLE `notes_documents` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`language` text DEFAULT 'auto' NOT NULL,
	`options_json` text NOT NULL,
	`pdf_settings_json` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `notes_documents_updated_idx` ON `notes_documents` (`updated_at`);--> statement-breakpoint
CREATE TABLE `processing_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`module` text NOT NULL,
	`target_id` text NOT NULL,
	`parent_id` text NOT NULL,
	`label` text NOT NULL,
	`status` text NOT NULL,
	`progress` real DEFAULT 0 NOT NULL,
	`error_code` text,
	`error_message` text,
	`provider` text,
	`model` text,
	`created_at` integer NOT NULL,
	`started_at` integer,
	`ended_at` integer
);
--> statement-breakpoint
CREATE INDEX `processing_jobs_created_idx` ON `processing_jobs` (`created_at`);--> statement-breakpoint
CREATE INDEX `processing_jobs_status_idx` ON `processing_jobs` (`status`);--> statement-breakpoint
CREATE TABLE `projects` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`custom_instructions` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `projects_updated_idx` ON `projects` (`updated_at`);--> statement-breakpoint
CREATE TABLE `questionnaire_fields` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`position` integer NOT NULL,
	`key` text NOT NULL,
	`label` text NOT NULL,
	`type` text NOT NULL,
	`required` integer DEFAULT false NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`options_json` text DEFAULT '[]' NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `questionnaire_fields_key_idx` ON `questionnaire_fields` (`project_id`,`key`);