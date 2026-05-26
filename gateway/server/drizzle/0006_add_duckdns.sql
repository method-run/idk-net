ALTER TABLE "node_identity" ADD COLUMN "duckdns_hostname" text;--> statement-breakpoint
ALTER TABLE "node_identity" ADD COLUMN "duckdns_token_encrypted" text;--> statement-breakpoint
ALTER TABLE "node_identity" ADD COLUMN "duckdns_token_iv" text;--> statement-breakpoint
ALTER TABLE "node_identity" ADD COLUMN "duckdns_last_checked_at" timestamptz;--> statement-breakpoint
ALTER TABLE "node_identity" ADD COLUMN "duckdns_last_success_at" timestamptz;--> statement-breakpoint
ALTER TABLE "node_identity" ADD COLUMN "duckdns_last_error" text;
