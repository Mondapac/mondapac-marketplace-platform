-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Seller accept flow, phase 2, part B2 (owner decision of 30 Nov 2026: "pickup not collected:
-- auto-cancel and full refund after 24 h, loss on the seller"): a ready pickup seller order its buyer
-- has not collected the Market's `order-ready-grace-hours` (AU 24) after it was ready is cancelled
-- by the platform (the job `ordering.cancel-uncollected-pickups`) and refunded in full. It is the
-- one cancel of a READY seller order: `seller_orders_cancelled_check` lets `uncollected` through
-- with `ready_at` set (still to ship), `cancel_kind` gains `uncollected`, and a new CHECK holds it to
-- an accepted, ready pickup.
-- Swapping a CHECK: dropped, then added NOT VALID, then validated (one migration transaction).
ALTER TABLE "ordering"."seller_orders"
  DROP CONSTRAINT "seller_orders_cancelled_check",
  DROP CONSTRAINT "seller_orders_cancel_kind_check";
ALTER TABLE "ordering"."seller_orders"
  ADD CONSTRAINT "seller_orders_cancelled_check" CHECK (
    "cancelled_at" IS NULL
    OR ("fulfilment" = 'to-ship' AND ("ready_at" IS NULL OR "cancel_kind" = 'uncollected'))
  ) NOT VALID,
  ADD CONSTRAINT "seller_orders_cancel_kind_check" CHECK (
    ("cancelled_at" IS NULL AND "cancel_kind" IS NULL)
    OR ("cancelled_at" IS NOT NULL AND "cancel_kind" IS NOT NULL
      AND "cancel_kind" IN ('admin', 'seller-rejected', 'customer', 'expired', 'not-ready',
        'uncollected'))
  ) NOT VALID,
  -- The platform cancels as uncollected only an accepted pickup order that was marked ready.
  ADD CONSTRAINT "seller_orders_uncollected_pickup_check" CHECK (
    "cancel_kind" IS DISTINCT FROM 'uncollected'
    OR ("delivery_method" = 'pickup' AND "ready_at" IS NOT NULL AND "accepted_at" IS NOT NULL)
  ) NOT VALID;
ALTER TABLE "ordering"."seller_orders" VALIDATE CONSTRAINT "seller_orders_cancelled_check";
ALTER TABLE "ordering"."seller_orders" VALIDATE CONSTRAINT "seller_orders_cancel_kind_check";
ALTER TABLE "ordering"."seller_orders" VALIDATE CONSTRAINT "seller_orders_uncollected_pickup_check";

-- Its refund: the reason `not-collected`, asked for by the platform (`system`, no account), a full
-- refund borne by the seller like the other platform cancels.
ALTER TABLE "ordering"."refunds"
  DROP CONSTRAINT "refunds_reason_check",
  DROP CONSTRAINT "refunds_seller_actor_check";
ALTER TABLE "ordering"."refunds"
  ADD CONSTRAINT "refunds_reason_check" CHECK (
    "reason" IN ('not-received', 'damaged', 'wrong-item', 'not-as-described', 'seller-cancelled',
      'other', 'item-unavailable', 'seller-rejected', 'customer-cancelled', 'acceptance-expired',
      'not-ready-in-time', 'not-collected')) NOT VALID,
  ADD CONSTRAINT "refunds_seller_actor_check" CHECK (
    ("actor_population" = 'admin'
      AND "reason" NOT IN ('item-unavailable', 'seller-rejected', 'customer-cancelled',
        'acceptance-expired', 'not-ready-in-time', 'not-collected'))
    OR ("actor_population" = 'seller' AND "reason" IN ('item-unavailable', 'seller-rejected')
      AND "loss_bearer" = 'seller' AND "loss_reason_code" IS NULL)
    OR ("actor_population" = 'customer' AND "reason" = 'customer-cancelled'
      AND "loss_bearer" = 'seller' AND "loss_reason_code" IS NULL)
    OR ("actor_population" = 'system'
      AND "reason" IN ('acceptance-expired', 'not-ready-in-time', 'not-collected')
      AND "loss_bearer" = 'seller' AND "loss_reason_code" IS NULL)
  ) NOT VALID;
ALTER TABLE "ordering"."refunds" VALIDATE CONSTRAINT "refunds_reason_check";
ALTER TABLE "ordering"."refunds" VALIDATE CONSTRAINT "refunds_seller_actor_check";

-- Only new orders (owner decision of 30 Nov 2026, 20261130190000): the platform cancels an
-- uncollected pickup only where its automatic cancels apply, like the expired and not-ready ones.
-- No row has the kind yet, so the swap validates nothing old.
ALTER TABLE "ordering"."seller_orders"
  DROP CONSTRAINT "seller_orders_auto_cancel_applies_check";
ALTER TABLE "ordering"."seller_orders"
  ADD CONSTRAINT "seller_orders_auto_cancel_applies_check" CHECK (
    "cancel_kind" IS NULL
    OR "cancel_kind" NOT IN ('expired', 'not-ready', 'uncollected')
    OR "auto_cancel_applies" = true) NOT VALID;
ALTER TABLE "ordering"."seller_orders" VALIDATE CONSTRAINT "seller_orders_auto_cancel_applies_check";
