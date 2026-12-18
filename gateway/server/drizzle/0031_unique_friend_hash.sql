-- Two friends with the same node name (<hash>.idknet) can not be told apart, so the name
-- is unique. A friend with no card yet has no name.
-- A database that already has two friends with one name stops here at startup: remove
-- one of them, then start again.
CREATE UNIQUE INDEX IF NOT EXISTS "trusted_peers_hash_domain_unique" ON "trusted_peers" ("hash_domain") WHERE "hash_domain" IS NOT NULL;
