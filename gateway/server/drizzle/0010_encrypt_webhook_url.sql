ALTER TABLE "node_identity" DROP COLUMN "webhook_url";--> statement-breakpoint
ALTER TABLE "node_identity" ADD COLUMN "webhook_url_encrypted" text;--> statement-breakpoint
ALTER TABLE "node_identity" ADD COLUMN "webhook_url_iv" text;
