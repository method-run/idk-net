-- Friends' nodes pin node_ca now. The old leaf fingerprint and the friend's personal CA are never read.
ALTER TABLE "trusted_peers" DROP COLUMN IF EXISTS "tls_fingerprint";--> statement-breakpoint
ALTER TABLE "trusted_peers" DROP COLUMN IF EXISTS "tls_ca_cert_pem";
