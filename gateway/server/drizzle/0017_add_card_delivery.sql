ALTER TABLE "trusted_peers" ADD COLUMN "card_confirmed_digest" text;--> statement-breakpoint
ALTER TABLE "trusted_peers" ADD COLUMN "card_next_attempt_at" timestamptz;--> statement-breakpoint
ALTER TABLE "trusted_peers" ADD COLUMN "card_failed_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "trusted_peers" ADD COLUMN "card_last_error" text;
