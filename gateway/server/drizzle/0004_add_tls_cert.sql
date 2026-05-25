ALTER TABLE "node_identity" ADD COLUMN "tls_cert_pem" text;--> statement-breakpoint
ALTER TABLE "node_identity" ADD COLUMN "tls_key_encrypted" text;--> statement-breakpoint
ALTER TABLE "node_identity" ADD COLUMN "tls_key_iv" text;--> statement-breakpoint
ALTER TABLE "node_identity" ADD COLUMN "tls_fingerprint" text;