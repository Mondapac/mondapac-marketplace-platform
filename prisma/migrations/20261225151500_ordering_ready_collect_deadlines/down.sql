-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20261225151500_ordering_ready_collect_deadlines. Dropping the columns drops their CHECKs
-- and column grants. Before a rollback turn the store hours switch off and let the stored deadlines
-- pass (ADR-0064 decision 10): the older release works them out at each read and cancels earlier.
ALTER TABLE "ordering"."seller_orders"
  DROP COLUMN "collect_deadline_at",
  DROP COLUMN "ready_deadline_at";
