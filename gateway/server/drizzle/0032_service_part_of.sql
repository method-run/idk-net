-- The app a service belongs to, such as GoToSocial for its web client. The admin panel
-- shows the two as one app.
ALTER TABLE "services" ADD COLUMN IF NOT EXISTS "part_of" varchar(64);
--> statement-breakpoint
UPDATE "services" SET "part_of" = left("name", -4) WHERE "app" = 'phanpy' AND "name" LIKE '%-web' AND "part_of" IS NULL;
