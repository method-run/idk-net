CREATE TABLE "services" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "name" varchar(64) NOT NULL UNIQUE,
  "tier" varchar(16) NOT NULL DEFAULT 'first-party',
  "upstream_url" text NOT NULL,
  "exposure" varchar(16) NOT NULL DEFAULT 'path',
  "egress" varchar(16) NOT NULL DEFAULT 'none',
  "enabled" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
