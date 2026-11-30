SET lock_timeout = '5s';

-- Expired seller orders and the platform's refunds have no place in the old checks: they must be
-- gone (or the environment rebuilt) before going down.
ALTER TABLE "ordering"."refunds"
  DROP CONSTRAINT "refunds_actor_account_check",
  DROP CONSTRAINT "refunds_reason_check",
  DROP CONSTRAINT "refunds_actor_population_check",
  DROP CONSTRAINT "refunds_seller_actor_check";
ALTER TABLE "ordering"."refunds"
  ADD CONSTRAINT "refunds_reason_check" CHECK (
    "reason" IN ('not-received', 'damaged', 'wrong-item', 'not-as-described', 'seller-cancelled',
      'other', 'item-unavailable', 'seller-rejected', 'customer-cancelled')),
  ADD CONSTRAINT "refunds_actor_population_check" CHECK (
    "actor_population" IN ('admin', 'seller', 'customer')),
  ADD CONSTRAINT "refunds_seller_actor_check" CHECK (
    ("actor_population" = 'admin'
      AND "reason" NOT IN ('item-unavailable', 'seller-rejected', 'customer-cancelled'))
    OR ("actor_population" = 'seller' AND "reason" IN ('item-unavailable', 'seller-rejected')
      AND "loss_bearer" = 'seller' AND "loss_reason_code" IS NULL)
    OR ("actor_population" = 'customer' AND "reason" = 'customer-cancelled'
      AND "loss_bearer" = 'seller' AND "loss_reason_code" IS NULL));
ALTER TABLE "ordering"."refunds"
  ALTER COLUMN "actor_account_id" SET NOT NULL;

ALTER TABLE "ordering"."seller_orders"
  DROP CONSTRAINT "seller_orders_expired_unaccepted_check",
  DROP CONSTRAINT "seller_orders_cancel_kind_check";
ALTER TABLE "ordering"."seller_orders"
  ADD CONSTRAINT "seller_orders_cancel_kind_check" CHECK (
    ("cancelled_at" IS NULL AND "cancel_kind" IS NULL)
    OR ("cancelled_at" IS NOT NULL AND "cancel_kind" IS NOT NULL
      AND "cancel_kind" IN ('admin', 'seller-rejected', 'customer')));
