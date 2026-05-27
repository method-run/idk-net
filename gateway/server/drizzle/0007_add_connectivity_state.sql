ALTER TABLE "node_identity" ADD COLUMN "connectivity_last_checked_at" timestamptz;--> statement-breakpoint
ALTER TABLE "node_identity" ADD COLUMN "connectivity_last_detected_ip" text;
