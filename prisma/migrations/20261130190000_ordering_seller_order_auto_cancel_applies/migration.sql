-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Seller accept flow, phase 2 (owner decision of 30 Nov 2026, "only new orders"): the platform's
-- automatic cancels (an unanswered acceptance, an order not ready in time, and later an uncollected
-- pickup) apply only to seller orders paid by a release that has them. 20261130100000 gave every
-- seller order paid before the acceptance step its payment time as `accepted_at`, so without an
-- explicit marker the ready deadline job read those old orders as accepted long ago and cancelled
-- and refunded them. `auto_cancel_applies` is that marker: written true at payment, false on every
-- older row. A constant default makes the ADD a catalogue change only (no table rewrite).
ALTER TABLE "ordering"."seller_orders"
  ADD COLUMN "auto_cancel_applies" BOOLEAN NOT NULL DEFAULT false;

-- Rows already under the new rules: paid with an acceptance deadline (only the acceptance step's
-- release writes `accept_by`), or already cancelled by the platform (so the CHECK below holds).
-- Every other paid row, including those paid while the acceptance step was off, stays false: on the
-- data they look exactly like the backfilled old orders, and the owner chose to leave those alone.
UPDATE "ordering"."seller_orders"
   SET "auto_cancel_applies" = true
 WHERE "auto_cancel_applies" = false
   AND ("accept_by" IS NOT NULL OR "cancel_kind" IN ('expired', 'not-ready'));

-- Marked only once paid; the platform cancels (expired, not-ready) only a marked order. Each NULL is
-- ruled out by name, so the CHECK never comes out NULL. Added NOT VALID (no scan under the ACCESS
-- EXCLUSIVE lock) and validated next, under a lock that lets writes through.
ALTER TABLE "ordering"."seller_orders"
  ADD CONSTRAINT "seller_orders_auto_cancel_paid_check" CHECK (
    "auto_cancel_applies" = false OR "paid_at" IS NOT NULL) NOT VALID,
  ADD CONSTRAINT "seller_orders_auto_cancel_applies_check" CHECK (
    "cancel_kind" IS NULL
    OR "cancel_kind" NOT IN ('expired', 'not-ready')
    OR "auto_cancel_applies" = true) NOT VALID;
ALTER TABLE "ordering"."seller_orders" VALIDATE CONSTRAINT "seller_orders_auto_cancel_paid_check";
ALTER TABLE "ordering"."seller_orders" VALIDATE CONSTRAINT "seller_orders_auto_cancel_applies_check";

-- Grants. The API writes it once, at payment.
GRANT UPDATE ("auto_cancel_applies") ON TABLE "ordering"."seller_orders" TO "mondapac_app";
