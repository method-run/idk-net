CREATE TABLE "trusted_devices" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "nickname" varchar(64) NOT NULL,
  "public_key_jwk" text NOT NULL,
  "status" varchar(16) NOT NULL DEFAULT 'active',
  "enrolled_at" timestamptz NOT NULL DEFAULT now(),
  "last_seen_at" timestamptz,
  "last_seen_ip" text
);
--> statement-breakpoint
CREATE UNIQUE INDEX "trusted_devices_public_key_jwk_unique" ON "trusted_devices" ("public_key_jwk");
