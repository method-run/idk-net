ALTER TABLE "node_identity" ADD COLUMN "webhook_url_encrypted" text;--> statement-breakpoint
ALTER TABLE "node_identity" ADD COLUMN "webhook_url_iv" text;--> statement-breakpoint
ALTER TABLE "node_identity" ADD COLUMN "webhook_last_fired_at" timestamptz;--> statement-breakpoint
ALTER TABLE "node_identity" ADD COLUMN "webhook_last_error" text;--> statement-breakpoint
ALTER TABLE "node_identity" ADD COLUMN "webhook_last_address" text;--> statement-breakpoint
ALTER TABLE "node_identity" ADD COLUMN "webhook_last_kind" text;
