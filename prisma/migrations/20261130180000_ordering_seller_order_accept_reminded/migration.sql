-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Seller accept flow, acceptance reminder (owner request of 30 Nov 2026): a seller whose new order is
-- still unanswered close to its deadline (`accept_by`) is reminded once, a few minutes ahead (the
-- admin's Order acceptance setting). The minute job `ordering.remind-unanswered-orders` stamps this
-- column with a guarded update and writes the event in the same unit, so the reminder fires once per
-- seller order however often the job runs or how many workers run it. Null: not reminded (yet).
-- A nullable column without a default is a catalogue-only change (no table rewrite).
ALTER TABLE "ordering"."seller_orders"
  ADD COLUMN "accept_reminded_at" TIMESTAMPTZ(6);

-- Only an order with an acceptance deadline is ever reminded.
ALTER TABLE "ordering"."seller_orders"
  ADD CONSTRAINT "seller_orders_accept_reminded_check" CHECK (
    "accept_reminded_at" IS NULL OR "accept_by" IS NOT NULL
  ) NOT VALID;
ALTER TABLE "ordering"."seller_orders" VALIDATE CONSTRAINT "seller_orders_accept_reminded_check";

-- Grants. The reminder job stamps it (column-level, like accepted_at and accept_by).
GRANT UPDATE ("accept_reminded_at") ON TABLE "ordering"."seller_orders" TO "mondapac_app";
