-- Each service may keep its own list of paths that friends' nodes can not reach. Null means
-- the default for the service's kind, which the node works out when it reads the row. The
-- guestbook checks the owner on its own pages, so its seeded row refuses nothing.
ALTER TABLE "services" ADD COLUMN IF NOT EXISTS "friend_refused_paths" jsonb;
--> statement-breakpoint
UPDATE "services" SET "friend_refused_paths" = '[]'::jsonb WHERE "name" = 'guestbook';
