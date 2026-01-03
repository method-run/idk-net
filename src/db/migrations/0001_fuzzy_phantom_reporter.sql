CREATE TABLE "trusted_peers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"nickname" text NOT NULL,
	"public_key" text NOT NULL,
	"endpoints" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"email" text,
	"access_policy" text DEFAULT 'allow_all' NOT NULL,
	"service_exceptions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"allow_sharing" boolean DEFAULT true NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"notes" text,
	"added_at" timestamp DEFAULT now() NOT NULL,
	"last_seen" timestamp,
	CONSTRAINT "trusted_peers_public_key_unique" UNIQUE("public_key")
);
--> statement-breakpoint
CREATE INDEX "idx_trusted_peers_public_key" ON "trusted_peers" USING btree ("public_key");--> statement-breakpoint
CREATE INDEX "idx_trusted_peers_status" ON "trusted_peers" USING btree ("status");