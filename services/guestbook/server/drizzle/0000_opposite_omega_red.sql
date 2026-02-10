CREATE TABLE "guestbook_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"author" varchar(255) NOT NULL,
	"body" text NOT NULL,
	"source" varchar(255) DEFAULT 'local' NOT NULL,
	"peer_public_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
