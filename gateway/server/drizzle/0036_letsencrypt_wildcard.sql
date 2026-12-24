-- In the easy mode, the node also keeps a Let's Encrypt wildcard for `*.<duck>.duckdns.org`,
-- so each app gets a public name under the Duck DNS name. The key is encrypted at rest like
-- the other Let's Encrypt key. The wildcard uses the same ACME account, so it has no
-- account key of its own.
ALTER TABLE "node_identity" ADD COLUMN IF NOT EXISTS "letsencrypt_wildcard_cert_pem" text;
--> statement-breakpoint
ALTER TABLE "node_identity" ADD COLUMN IF NOT EXISTS "letsencrypt_wildcard_key_encrypted" text;
--> statement-breakpoint
ALTER TABLE "node_identity" ADD COLUMN IF NOT EXISTS "letsencrypt_wildcard_key_iv" text;
--> statement-breakpoint
ALTER TABLE "node_identity" ADD COLUMN IF NOT EXISTS "letsencrypt_wildcard_not_after" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "node_identity" ADD COLUMN IF NOT EXISTS "letsencrypt_wildcard_last_attempt_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "node_identity" ADD COLUMN IF NOT EXISTS "letsencrypt_wildcard_last_error" text;
--> statement-breakpoint
-- Each app keeps the public name it got when you added it in the easy mode, such as
-- `social.alice.duckdns.org`. Null: the app has only its `.idknet` name. The name stays
-- when you change the mode or the Duck DNS name, so an app keeps its name.
ALTER TABLE "services" ADD COLUMN IF NOT EXISTS "public_host" varchar(253);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "services_public_host_unique" ON "services" ("public_host");
