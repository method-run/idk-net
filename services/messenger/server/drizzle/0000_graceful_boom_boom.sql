CREATE TABLE "messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"friend_hash_domain" varchar(8) NOT NULL,
	"direction" varchar(16) NOT NULL,
	"status" varchar(16) NOT NULL,
	"failure" varchar(16),
	"body" text NOT NULL,
	"peer_public_key" text,
	"remote_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "messages_friend_created_idx" ON "messages" USING btree ("friend_hash_domain","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "messages_friend_remote_id_idx" ON "messages" USING btree ("friend_hash_domain","remote_id");