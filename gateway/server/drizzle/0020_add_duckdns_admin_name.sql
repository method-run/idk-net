ALTER TABLE "node_identity" ADD COLUMN "duckdns_admin_hostname" text;--> statement-breakpoint
ALTER TABLE "node_identity" ADD COLUMN "duckdns_admin_ip" text;--> statement-breakpoint
ALTER TABLE "node_identity" ADD COLUMN "duckdns_admin_last_success_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "node_identity" ADD COLUMN "duckdns_admin_last_error" text;
