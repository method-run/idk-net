ALTER TABLE "node_identity" ADD COLUMN "custom_ca_cert_pem" text;--> statement-breakpoint
ALTER TABLE "node_identity" ADD COLUMN "custom_ca_key_encrypted" text;--> statement-breakpoint
ALTER TABLE "node_identity" ADD COLUMN "custom_ca_key_iv" text;
