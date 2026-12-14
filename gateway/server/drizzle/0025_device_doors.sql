-- The address each trusted device last used on each door, and whether the door sent it
-- Let's Encrypt there. The CA panel uses them to tell which devices need the personal CA.
ALTER TABLE "trusted_devices" ADD COLUMN "admin_door_name" text;--> statement-breakpoint
ALTER TABLE "trusted_devices" ADD COLUMN "admin_door_lets_encrypt" boolean;--> statement-breakpoint
ALTER TABLE "trusted_devices" ADD COLUMN "public_door_name" text;--> statement-breakpoint
ALTER TABLE "trusted_devices" ADD COLUMN "public_door_lets_encrypt" boolean;
