CREATE TABLE "node_identity" (
	"id" serial PRIMARY KEY NOT NULL,
	"nickname" text NOT NULL,
	"public_key" text NOT NULL,
	"private_key_encrypted" text NOT NULL,
	"encryption_iv" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "node_identity_public_key_unique" UNIQUE("public_key")
);
--> statement-breakpoint
CREATE TABLE "system_meta" (
	"id" serial PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"value" text NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "system_meta_key_unique" UNIQUE("key")
);
