CREATE TABLE "node_cas" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "role" varchar(16) NOT NULL,
  "cert_pem" text NOT NULL,
  "key_encrypted" text NOT NULL,
  "key_iv" text NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE UNIQUE INDEX "node_cas_one_current" ON "node_cas" ("role") WHERE "role" = 'current';--> statement-breakpoint
INSERT INTO "node_cas" ("role", "cert_pem", "key_encrypted", "key_iv")
  SELECT 'current', "custom_ca_cert_pem", "custom_ca_key_encrypted", "custom_ca_key_iv"
  FROM "node_identity"
  WHERE "custom_ca_cert_pem" IS NOT NULL
    AND "custom_ca_key_encrypted" IS NOT NULL
    AND "custom_ca_key_iv" IS NOT NULL
  LIMIT 1;--> statement-breakpoint
ALTER TABLE "node_identity" DROP COLUMN "custom_ca_cert_pem";--> statement-breakpoint
ALTER TABLE "node_identity" DROP COLUMN "custom_ca_key_encrypted";--> statement-breakpoint
ALTER TABLE "node_identity" DROP COLUMN "custom_ca_key_iv";
