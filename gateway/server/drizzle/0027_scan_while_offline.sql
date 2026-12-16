-- A friend you scanned while their node was offline has a node code and an address, but
-- no card yet: no keys and no hash domain until the card loop fetches the card.
ALTER TABLE "trusted_peers" ALTER COLUMN "public_key" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "trusted_peers" ALTER COLUMN "hash_domain" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "trusted_peers" ALTER COLUMN "hash_domain" DROP DEFAULT;
