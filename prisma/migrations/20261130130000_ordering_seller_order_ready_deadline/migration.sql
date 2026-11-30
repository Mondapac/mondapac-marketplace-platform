-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Seller accept flow, phase 2 (owner decision Q4 of 30 Nov 2026): an accepted seller order still not
-- ready long after its ready-by promise (the Market's `readyGraceHours`, AU 24) is cancelled by the
-- platform (the deadline job) and refunded in full, the loss on the seller. `cancel_kind` gains
-- `not-ready`, set only on an accepted order, with no reject reason.
-- Swapping a CHECK: dropped, then added NOT VALID, then validated (one migration transaction).
ALTER TABLE "ordering"."seller_orders"
  DROP CONSTRAINT "seller_orders_cancel_kind_check";
ALTER TABLE "ordering"."seller_orders"
  ADD CONSTRAINT "seller_orders_cancel_kind_check" CHECK (
    ("cancelled_at" IS NULL AND "cancel_kind" IS NULL)
    OR ("cancelled_at" IS NOT NULL AND "cancel_kind" IS NOT NULL
      AND "cancel_kind" IN ('admin', 'seller-rejected', 'customer', 'expired', 'not-ready'))
  ) NOT VALID,
  -- The platform cancels for not being ready only an order its seller accepted.
  ADD CONSTRAINT "seller_orders_not_ready_accepted_check" CHECK (
    "cancel_kind" IS DISTINCT FROM 'not-ready' OR "accepted_at" IS NOT NULL
  ) NOT VALID;
ALTER TABLE "ordering"."seller_orders" VALIDATE CONSTRAINT "seller_orders_cancel_kind_check";
ALTER TABLE "ordering"."seller_orders" VALIDATE CONSTRAINT "seller_orders_not_ready_accepted_check";

-- Its refund: the reason `not-ready-in-time`, asked for by the platform (`system`, no account), a
-- full refund borne by the seller like an expired acceptance.
ALTER TABLE "ordering"."refunds"
  DROP CONSTRAINT "refunds_reason_check",
  DROP CONSTRAINT "refunds_seller_actor_check";
ALTER TABLE "ordering"."refunds"
  ADD CONSTRAINT "refunds_reason_check" CHECK (
    "reason" IN ('not-received', 'damaged', 'wrong-item', 'not-as-described', 'seller-cancelled',
      'other', 'item-unavailable', 'seller-rejected', 'customer-cancelled', 'acceptance-expired',
      'not-ready-in-time')) NOT VALID,
  ADD CONSTRAINT "refunds_seller_actor_check" CHECK (
    ("actor_population" = 'admin'
      AND "reason" NOT IN ('item-unavailable', 'seller-rejected', 'customer-cancelled',
        'acceptance-expired', 'not-ready-in-time'))
    OR ("actor_population" = 'seller' AND "reason" IN ('item-unavailable', 'seller-rejected')
      AND "loss_bearer" = 'seller' AND "loss_reason_code" IS NULL)
    OR ("actor_population" = 'customer' AND "reason" = 'customer-cancelled'
      AND "loss_bearer" = 'seller' AND "loss_reason_code" IS NULL)
    OR ("actor_population" = 'system' AND "reason" IN ('acceptance-expired', 'not-ready-in-time')
      AND "loss_bearer" = 'seller' AND "loss_reason_code" IS NULL)
  ) NOT VALID;
ALTER TABLE "ordering"."refunds" VALIDATE CONSTRAINT "refunds_reason_check";
ALTER TABLE "ordering"."refunds" VALIDATE CONSTRAINT "refunds_seller_actor_check";
