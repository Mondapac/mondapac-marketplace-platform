SET lock_timeout = '5s';

-- Seller orders cancelled for not being ready and their refunds have no place in the old checks:
-- they must be gone (or the environment rebuilt) before going down.
ALTER TABLE "ordering"."refunds"
  DROP CONSTRAINT "refunds_reason_check",
  DROP CONSTRAINT "refunds_seller_actor_check";
ALTER TABLE "ordering"."refunds"
  ADD CONSTRAINT "refunds_reason_check" CHECK (
    "reason" IN ('not-received', 'damaged', 'wrong-item', 'not-as-described', 'seller-cancelled',
      'other', 'item-unavailable', 'seller-rejected', 'customer-cancelled', 'acceptance-expired')),
  ADD CONSTRAINT "refunds_seller_actor_check" CHECK (
    ("actor_population" = 'admin'
      AND "reason" NOT IN ('item-unavailable', 'seller-rejected', 'customer-cancelled',
        'acceptance-expired'))
    OR ("actor_population" = 'seller' AND "reason" IN ('item-unavailable', 'seller-rejected')
      AND "loss_bearer" = 'seller' AND "loss_reason_code" IS NULL)
    OR ("actor_population" = 'customer' AND "reason" = 'customer-cancelled'
      AND "loss_bearer" = 'seller' AND "loss_reason_code" IS NULL)
    OR ("actor_population" = 'system' AND "reason" = 'acceptance-expired'
      AND "loss_bearer" = 'seller' AND "loss_reason_code" IS NULL));

ALTER TABLE "ordering"."seller_orders"
  DROP CONSTRAINT "seller_orders_not_ready_accepted_check",
  DROP CONSTRAINT "seller_orders_cancel_kind_check";
ALTER TABLE "ordering"."seller_orders"
  ADD CONSTRAINT "seller_orders_cancel_kind_check" CHECK (
    ("cancelled_at" IS NULL AND "cancel_kind" IS NULL)
    OR ("cancelled_at" IS NOT NULL AND "cancel_kind" IS NOT NULL
      AND "cancel_kind" IN ('admin', 'seller-rejected', 'customer', 'expired')));
