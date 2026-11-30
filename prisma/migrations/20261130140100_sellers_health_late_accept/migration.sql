-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Seller health formula v2 (owner decision of 30 Nov 2026): late acceptance. Per seller and local
-- day, the seller orders measured against their acceptance target (accepted that day, or cancelled
-- that day for want of an answer) and how many of them were accepted after the target or never.
-- Days counted before hold 0 and 0 (no data), and the nightly recount fills the last three days.
-- A constant default is a catalogue change only (no table rewrite).
ALTER TABLE "sellers"."seller_health_days"
  ADD COLUMN "accept_orders" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "late_accept_orders" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "sellers"."seller_health_days"
  ADD CONSTRAINT "seller_health_days_accept_counts_check" CHECK (
    "accept_orders" >= 0 AND "late_accept_orders" >= 0) NOT VALID,
  ADD CONSTRAINT "seller_health_days_late_accept_check" CHECK (
    "late_accept_orders" <= "accept_orders") NOT VALID;
ALTER TABLE "sellers"."seller_health_days" VALIDATE CONSTRAINT "seller_health_days_accept_counts_check";
ALTER TABLE "sellers"."seller_health_days" VALIDATE CONSTRAINT "seller_health_days_late_accept_check";
