-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Seller accept flow, phase 2 (owner decisions Q1 and Q5 of 30 Nov 2026): a paid seller order whose
-- seller did not accept or reject it by `accept_by` is cancelled by the platform (the deadline job)
-- and refunded in full, the loss on the seller. `cancel_kind` gains `expired`, set only on an order
-- never accepted (like a rejection), with no reject reason.
-- Swapping a CHECK: dropped, then added NOT VALID, then validated, in one migration transaction.
-- The DROP takes an ACCESS EXCLUSIVE lock held to commit, so the VALIDATE scan runs under it too
-- (review, Mojtaba): fine for these small tables, with lock_timeout failing fast. A large table
-- would take the VALIDATE in a transaction of its own.
ALTER TABLE "ordering"."seller_orders"
  DROP CONSTRAINT "seller_orders_cancel_kind_check";
ALTER TABLE "ordering"."seller_orders"
  ADD CONSTRAINT "seller_orders_cancel_kind_check" CHECK (
    ("cancelled_at" IS NULL AND "cancel_kind" IS NULL)
    OR ("cancelled_at" IS NOT NULL AND "cancel_kind" IS NOT NULL
      AND "cancel_kind" IN ('admin', 'seller-rejected', 'customer', 'expired'))
  ) NOT VALID,
  -- The platform expires only an order its seller has not accepted.
  ADD CONSTRAINT "seller_orders_expired_unaccepted_check" CHECK (
    "cancel_kind" IS DISTINCT FROM 'expired' OR "accepted_at" IS NULL
  ) NOT VALID;
ALTER TABLE "ordering"."seller_orders" VALIDATE CONSTRAINT "seller_orders_cancel_kind_check";
ALTER TABLE "ordering"."seller_orders" VALIDATE CONSTRAINT "seller_orders_expired_unaccepted_check";

-- The refund of an expired seller order: the reason `acceptance-expired`, asked for by the platform
-- itself (a new actor population `system`, with no account). Like a rejection it is a full refund
-- borne by the seller: the seller ledger reverses its share and the platform loses only the card
-- fee. Every other population keeps its account (the pair CHECK below).
ALTER TABLE "ordering"."refunds"
  ALTER COLUMN "actor_account_id" DROP NOT NULL;
ALTER TABLE "ordering"."refunds"
  DROP CONSTRAINT "refunds_reason_check",
  DROP CONSTRAINT "refunds_actor_population_check",
  DROP CONSTRAINT "refunds_seller_actor_check";
ALTER TABLE "ordering"."refunds"
  ADD CONSTRAINT "refunds_reason_check" CHECK (
    "reason" IN ('not-received', 'damaged', 'wrong-item', 'not-as-described', 'seller-cancelled',
      'other', 'item-unavailable', 'seller-rejected', 'customer-cancelled', 'acceptance-expired'))
    NOT VALID,
  ADD CONSTRAINT "refunds_actor_population_check" CHECK (
    "actor_population" IN ('admin', 'seller', 'customer', 'system')) NOT VALID,
  ADD CONSTRAINT "refunds_seller_actor_check" CHECK (
    ("actor_population" = 'admin'
      AND "reason" NOT IN ('item-unavailable', 'seller-rejected', 'customer-cancelled',
        'acceptance-expired'))
    OR ("actor_population" = 'seller' AND "reason" IN ('item-unavailable', 'seller-rejected')
      AND "loss_bearer" = 'seller' AND "loss_reason_code" IS NULL)
    OR ("actor_population" = 'customer' AND "reason" = 'customer-cancelled'
      AND "loss_bearer" = 'seller' AND "loss_reason_code" IS NULL)
    OR ("actor_population" = 'system' AND "reason" = 'acceptance-expired'
      AND "loss_bearer" = 'seller' AND "loss_reason_code" IS NULL)
  ) NOT VALID,
  -- An account exactly when a person asked: never for the platform's own refund. Each NULL is ruled
  -- out by name, so the CHECK never comes out NULL.
  ADD CONSTRAINT "refunds_actor_account_check" CHECK (
    ("actor_population" = 'system' AND "actor_account_id" IS NULL)
    OR ("actor_population" <> 'system' AND "actor_account_id" IS NOT NULL)
  ) NOT VALID;
ALTER TABLE "ordering"."refunds" VALIDATE CONSTRAINT "refunds_reason_check";
ALTER TABLE "ordering"."refunds" VALIDATE CONSTRAINT "refunds_actor_population_check";
ALTER TABLE "ordering"."refunds" VALIDATE CONSTRAINT "refunds_seller_actor_check";
ALTER TABLE "ordering"."refunds" VALIDATE CONSTRAINT "refunds_actor_account_check";
