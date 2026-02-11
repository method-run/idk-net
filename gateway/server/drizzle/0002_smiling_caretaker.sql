ALTER TABLE "node_identity" ADD COLUMN "hash_domain" varchar(8) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "trusted_peers" ADD COLUMN "hash_domain" varchar(8) DEFAULT '' NOT NULL;