-- The post-quantum half of the node's identity: an ML-DSA-87 key beside Ed25519, and a
-- node CA (ML-DSA-87) with a leaf for <hash>.idknet that the doors send to friends' nodes.
ALTER TABLE "node_identity" ADD COLUMN "mldsa_public_key" text;--> statement-breakpoint
ALTER TABLE "node_identity" ADD COLUMN "mldsa_private_key_encrypted" text;--> statement-breakpoint
ALTER TABLE "node_identity" ADD COLUMN "mldsa_key_iv" text;--> statement-breakpoint
ALTER TABLE "node_identity" ADD COLUMN "node_ca_cert_pem" text;--> statement-breakpoint
ALTER TABLE "node_identity" ADD COLUMN "node_ca_key_encrypted" text;--> statement-breakpoint
ALTER TABLE "node_identity" ADD COLUMN "node_ca_key_iv" text;--> statement-breakpoint
ALTER TABLE "node_identity" ADD COLUMN "node_leaf_cert_pem" text;--> statement-breakpoint
ALTER TABLE "node_identity" ADD COLUMN "node_leaf_key_encrypted" text;--> statement-breakpoint
ALTER TABLE "node_identity" ADD COLUMN "node_leaf_key_iv" text;--> statement-breakpoint
-- Card v4 is a clean break: friends from card v2 and v3 have no node code and no ML-DSA
-- key, and can not pass the new checks. The owner swaps node codes with each friend again.
DELETE FROM "trusted_peers";--> statement-breakpoint
ALTER TABLE "trusted_peers" ADD COLUMN "node_code" text;--> statement-breakpoint
ALTER TABLE "trusted_peers" ADD COLUMN "mldsa_public_key" text;--> statement-breakpoint
ALTER TABLE "trusted_peers" ADD COLUMN "node_ca_cert_pem" text;--> statement-breakpoint
ALTER TABLE "trusted_peers" ADD COLUMN "card_issued_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "trusted_peers" ADD CONSTRAINT "trusted_peers_node_code_unique" UNIQUE("node_code");
