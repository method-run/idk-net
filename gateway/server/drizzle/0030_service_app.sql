-- The app that a setup page added, such as GoToSocial or its web client.
ALTER TABLE "services" ADD COLUMN IF NOT EXISTS "app" varchar(32);
