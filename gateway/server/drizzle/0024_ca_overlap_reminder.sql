-- When the node emailed the owner that the overlap ends soon. One email per end date: an
-- extension clears it.
ALTER TABLE "node_cas" ADD COLUMN "overlap_reminded_at" timestamp with time zone;
