-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Seller accept flow, phase 1 (owner decisions of 30 Nov 2026): one seller order can now be
-- cancelled on its own, by its seller rejecting it before accepting (a reason from a fixed list) or
-- by the buyer until it is ready, besides an admin's Cancel and refund of the whole order.
-- `cancel_kind` says who cancelled it; `reject_reason` is the seller's reason. Both are written
-- once, in the unit that stamps `cancelled_at`. Adding nullable columns is a catalogue change only.
ALTER TABLE "ordering"."seller_orders"
  ADD COLUMN "cancel_kind" TEXT,
  ADD COLUMN "reject_reason" TEXT;

-- Every seller order cancelled so far was cancelled by an admin (Cancel and refund, BUG-017).
UPDATE "ordering"."seller_orders"
   SET "cancel_kind" = 'admin'
 WHERE "cancelled_at" IS NOT NULL
   AND "cancel_kind" IS NULL;

-- A kind exactly when cancelled; a reason exactly when the seller rejected it. Each NULL is ruled
-- out by name: a CHECK that comes out NULL passes, so `x IN (...)` alone would let a NULL through.
-- Added NOT VALID (no scan under the ACCESS EXCLUSIVE lock) and validated next, under a lock that
-- lets writes through.
ALTER TABLE "ordering"."seller_orders"
  ADD CONSTRAINT "seller_orders_cancel_kind_check" CHECK (
    ("cancelled_at" IS NULL AND "cancel_kind" IS NULL)
    OR ("cancelled_at" IS NOT NULL AND "cancel_kind" IS NOT NULL
      AND "cancel_kind" IN ('admin', 'seller-rejected', 'customer'))
  ) NOT VALID,
  ADD CONSTRAINT "seller_orders_reject_reason_check" CHECK (
    ("cancel_kind" = 'seller-rejected' AND "reject_reason" IS NOT NULL
      AND "reject_reason" IN ('unavailable', 'closed', 'over-capacity', 'other'))
    OR ("cancel_kind" IS DISTINCT FROM 'seller-rejected' AND "reject_reason" IS NULL)
  ) NOT VALID,
  -- A seller rejects only an order it has not accepted.
  ADD CONSTRAINT "seller_orders_rejected_unaccepted_check" CHECK (
    "cancel_kind" IS DISTINCT FROM 'seller-rejected' OR "accepted_at" IS NULL
  ) NOT VALID;
ALTER TABLE "ordering"."seller_orders" VALIDATE CONSTRAINT "seller_orders_cancel_kind_check";
ALTER TABLE "ordering"."seller_orders" VALIDATE CONSTRAINT "seller_orders_reject_reason_check";
ALTER TABLE "ordering"."seller_orders" VALIDATE CONSTRAINT "seller_orders_rejected_unaccepted_check";

-- The refund of a rejected or buyer-cancelled seller order: the reason `seller-rejected` (asked for
-- by the seller) or `customer-cancelled` (asked for by the buyer, a new actor population). Like an
-- unavailable item, both are full refunds borne by the seller: the seller ledger reverses its
-- share and the platform loses only the card fee. An admin refund keeps its reasons.
-- Swapping a CHECK: dropped, then added NOT VALID, then validated (one migration transaction).
ALTER TABLE "ordering"."refunds"
  DROP CONSTRAINT "refunds_reason_check",
  DROP CONSTRAINT "refunds_actor_population_check",
  DROP CONSTRAINT "refunds_seller_actor_check";
ALTER TABLE "ordering"."refunds"
  ADD CONSTRAINT "refunds_reason_check" CHECK (
    "reason" IN ('not-received', 'damaged', 'wrong-item', 'not-as-described', 'seller-cancelled',
      'other', 'item-unavailable', 'seller-rejected', 'customer-cancelled')) NOT VALID,
  ADD CONSTRAINT "refunds_actor_population_check" CHECK (
    "actor_population" IN ('admin', 'seller', 'customer')) NOT VALID,
  ADD CONSTRAINT "refunds_seller_actor_check" CHECK (
    ("actor_population" = 'admin'
      AND "reason" NOT IN ('item-unavailable', 'seller-rejected', 'customer-cancelled'))
    OR ("actor_population" = 'seller' AND "reason" IN ('item-unavailable', 'seller-rejected')
      AND "loss_bearer" = 'seller' AND "loss_reason_code" IS NULL)
    OR ("actor_population" = 'customer' AND "reason" = 'customer-cancelled'
      AND "loss_bearer" = 'seller' AND "loss_reason_code" IS NULL)
  ) NOT VALID;
ALTER TABLE "ordering"."refunds" VALIDATE CONSTRAINT "refunds_reason_check";
ALTER TABLE "ordering"."refunds" VALIDATE CONSTRAINT "refunds_actor_population_check";
ALTER TABLE "ordering"."refunds" VALIDATE CONSTRAINT "refunds_seller_actor_check";

-- The 24-hour count and sum of a seller's own refunds (the seller refund caps, Hassan F2) count
-- only units the seller marked unavailable: a rejection refunds an order the seller never
-- accepted, which the deadline would cancel anyway. The index-only scan keeps its predicate.
-- The table is small (the switch was off everywhere until 30 Nov 2026): no CONCURRENTLY.
DROP INDEX "ordering"."refunds_market_id_seller_id_requested_at_idx";
CREATE INDEX "refunds_market_id_seller_id_requested_at_idx" ON "ordering"."refunds" ("market_id", "seller_id", "requested_at")
  INCLUDE ("gross_amount")
  WHERE "actor_population" = 'seller' AND "reason" = 'item-unavailable' AND "state" <> 'failed';

-- Grants. The API writes both, in the cancelling unit.
GRANT UPDATE ("cancel_kind", "reject_reason") ON TABLE "ordering"."seller_orders" TO "mondapac_app";
