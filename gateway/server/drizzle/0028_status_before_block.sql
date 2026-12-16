-- The status a friend had when you blocked them, so unblock gives back that status and no more.
ALTER TABLE "trusted_peers" ADD COLUMN "status_before_block" varchar(20);
