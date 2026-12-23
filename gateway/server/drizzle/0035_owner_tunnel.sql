-- The owner tunnel: the node's WireGuard key, and your devices on the tunnel. The private
-- key is encrypted at rest like the node's other keys, and the table holds one row. A
-- device's private key is never stored. Each device keeps the address, port, and subnet
-- that its config names, so the admin page can tell when it needs a new config. Two
-- active devices can not share a tunnel address; a revoked device frees it.
CREATE TABLE IF NOT EXISTS "owner_tunnel_server" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"public_key" text NOT NULL,
	"private_key_encrypted" text NOT NULL,
	"key_iv" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "owner_tunnel_server_singleton" CHECK ("id" = 1)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "owner_tunnel_devices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(64) NOT NULL,
	"public_key" text NOT NULL,
	"address" varchar(15) NOT NULL,
	"endpoint_host" text NOT NULL,
	"endpoint_port" integer NOT NULL,
	"subnet_base" varchar(11) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "owner_tunnel_devices_public_key_unique" UNIQUE("public_key")
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "owner_tunnel_devices_active_address_unique" ON "owner_tunnel_devices" ("address") WHERE "revoked_at" IS NULL;
