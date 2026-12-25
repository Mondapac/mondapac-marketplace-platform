-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- ADR-0064 decision 6 (seller panel upgrade PR 1.3): while the Market's store hours switch is on, the
-- two deadlines of the platform's automatic cancels are worked out once, from the store's own hours,
-- when their clock starts, and never move: `ready_deadline_at` at the acceptance (by the seller, or at
-- payment) and `collect_deadline_at` at the ready mark of a pickup. NULL: that step was taken while
-- the switch was off (or before this release), and the jobs work the deadline out at each read, as
-- before. Adding nullable columns is a catalogue change only; nothing is backfilled.
ALTER TABLE "ordering"."seller_orders"
  ADD COLUMN "ready_deadline_at" TIMESTAMPTZ(6),
  ADD COLUMN "collect_deadline_at" TIMESTAMPTZ(6);

-- Each only next to the time that starts it, and never before it. Added NOT VALID and validated next.
-- The whole file is one transaction, so the ACCESS EXCLUSIVE lock of the ALTERs stays until the scan
-- has finished; every row is null and the table is small today, so that is short.
ALTER TABLE "ordering"."seller_orders"
  ADD CONSTRAINT "seller_orders_ready_deadline_check" CHECK (
    "ready_deadline_at" IS NULL
    OR ("accepted_at" IS NOT NULL AND "ready_deadline_at" >= "accepted_at")) NOT VALID,
  ADD CONSTRAINT "seller_orders_collect_deadline_check" CHECK (
    "collect_deadline_at" IS NULL
    OR ("ready_at" IS NOT NULL AND "delivery_method" = 'pickup'
      AND "collect_deadline_at" >= "ready_at")) NOT VALID;
ALTER TABLE "ordering"."seller_orders" VALIDATE CONSTRAINT "seller_orders_ready_deadline_check";
ALTER TABLE "ordering"."seller_orders" VALIDATE CONSTRAINT "seller_orders_collect_deadline_check";

-- Grants. The API writes them with the acceptance and the ready mark.
GRANT UPDATE ("ready_deadline_at", "collect_deadline_at") ON TABLE "ordering"."seller_orders" TO "mondapac_app";
