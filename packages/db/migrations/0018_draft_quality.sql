ALTER TABLE "document_sections" ADD COLUMN "completeness_note" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "document_sections" ADD COLUMN "cut_off" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "instance_settings" ADD COLUMN "default_model_context" integer;