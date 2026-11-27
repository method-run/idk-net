ALTER TABLE "node_identity" ADD COLUMN "letsencrypt_cert_pem" text;--> statement-breakpoint
ALTER TABLE "node_identity" ADD COLUMN "letsencrypt_key_encrypted" text;--> statement-breakpoint
ALTER TABLE "node_identity" ADD COLUMN "letsencrypt_key_iv" text;--> statement-breakpoint
ALTER TABLE "node_identity" ADD COLUMN "letsencrypt_account_key_encrypted" text;--> statement-breakpoint
ALTER TABLE "node_identity" ADD COLUMN "letsencrypt_account_key_iv" text;--> statement-breakpoint
ALTER TABLE "node_identity" ADD COLUMN "letsencrypt_not_after" timestamptz;--> statement-breakpoint
ALTER TABLE "node_identity" ADD COLUMN "letsencrypt_last_attempt_at" timestamptz;--> statement-breakpoint
ALTER TABLE "node_identity" ADD COLUMN "letsencrypt_last_error" text;
