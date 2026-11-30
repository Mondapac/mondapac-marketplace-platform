SET lock_timeout = '5s';

-- Refunds of a rejected or buyer-cancelled seller order have no place in the old checks: they
-- must be gone (or the environment rebuilt) before going down.
ALTER TABLE "ordering"."refunds"
  DROP CONSTRAINT "refunds_reason_check",
  DROP CONSTRAINT "refunds_actor_population_check",
  DROP CONSTRAINT "refunds_seller_actor_check";
ALTER TABLE "ordering"."refunds"
  ADD CONSTRAINT "refunds_reason_check" CHECK (
    "reason" IN ('not-received', 'damaged', 'wrong-item', 'not-as-described', 'seller-cancelled',
      'other', 'item-unavailable')),
  ADD CONSTRAINT "refunds_actor_population_check" CHECK ("actor_population" IN ('admin', 'seller')),
  ADD CONSTRAINT "refunds_seller_actor_check" CHECK (
    ("actor_population" = 'admin' AND "reason" <> 'item-unavailable')
    OR ("actor_population" = 'seller' AND "reason" = 'item-unavailable'
      AND "loss_bearer" = 'seller' AND "loss_reason_code" IS NULL));

DROP INDEX "ordering"."refunds_market_id_seller_id_requested_at_idx";
CREATE INDEX "refunds_market_id_seller_id_requested_at_idx" ON "ordering"."refunds" ("market_id", "seller_id", "requested_at")
  INCLUDE ("gross_amount")
  WHERE "actor_population" = 'seller' AND "state" <> 'failed';

ALTER TABLE "ordering"."seller_orders"
  DROP COLUMN "reject_reason",
  DROP COLUMN "cancel_kind";
