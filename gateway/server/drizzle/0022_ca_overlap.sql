-- The overlap after the owner replaces the CA: the old CA keeps the role 'previous', with its
-- signed copy of the new CA and the end of the overlap. At most one previous CA.
ALTER TABLE "node_cas" ADD COLUMN "cross_signed_pem" text;--> statement-breakpoint
ALTER TABLE "node_cas" ADD COLUMN "overlap_ends_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "node_cas_one_previous" ON "node_cas" ("role") WHERE "role" = 'previous';
