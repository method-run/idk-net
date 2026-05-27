CREATE TABLE "notification_provider" (
  "identity_id" uuid PRIMARY KEY NOT NULL,
  "smtp_host" text NOT NULL,
  "smtp_port" integer NOT NULL,
  "smtp_secure" boolean NOT NULL DEFAULT true,
  "smtp_username" text NOT NULL,
  "smtp_password_encrypted" text NOT NULL,
  "smtp_password_iv" text NOT NULL,
  "smtp_from" text NOT NULL,
  "notify_email_to" text NOT NULL,
  "last_sent_at" timestamptz,
  "last_send_error" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
ALTER TABLE "notification_provider"
  ADD CONSTRAINT "notification_provider_identity_id_fk"
  FOREIGN KEY ("identity_id") REFERENCES "node_identity"("id") ON DELETE CASCADE;
