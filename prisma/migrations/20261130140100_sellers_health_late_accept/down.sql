-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20261130140100_sellers_health_late_accept. Dropping the columns drops their CHECKs.
-- Snapshots stored by formula v2 keep their late acceptance result in `metrics`, which the older
-- build refuses to read: the nightly run (or Recalculate now) replaces today's snapshot after going
-- down.
ALTER TABLE "sellers"."seller_health_days"
  DROP COLUMN "late_accept_orders",
  DROP COLUMN "accept_orders";
