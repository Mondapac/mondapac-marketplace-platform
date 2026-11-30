-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Seller accept flow, phase 2 (owner decision of 30 Nov 2026: acceptance speed is a seller health
-- metric). `accept_target_at` is the time by which the seller should have accepted, fixed at payment
-- next to `accept_by` from the Market's target minutes, on the same clock (clock minutes for
-- instant and same day, business minutes for scheduled and pickup, in the seller's zone), and never
-- after the deadline. An order accepted after it, or never answered, counts as a late acceptance.
-- Null where the step is off (accepted at payment) and on seller orders paid before it existed.
-- Adding a nullable column is a catalogue change only.
ALTER TABLE "ordering"."seller_orders"
  ADD COLUMN "accept_target_at" TIMESTAMPTZ(6);

-- Only next to a deadline, and between the payment and the deadline. Added NOT VALID (no scan under
-- the ACCESS EXCLUSIVE lock) and validated next; every row is null, so the scan finds nothing.
ALTER TABLE "ordering"."seller_orders"
  ADD CONSTRAINT "seller_orders_accept_target_check" CHECK (
    "accept_target_at" IS NULL
    OR ("accept_by" IS NOT NULL AND "accept_target_at" >= "paid_at"
      AND "accept_target_at" <= "accept_by")) NOT VALID;
ALTER TABLE "ordering"."seller_orders" VALIDATE CONSTRAINT "seller_orders_accept_target_check";

-- Grants. The API writes it at payment.
GRANT UPDATE ("accept_target_at") ON TABLE "ordering"."seller_orders" TO "mondapac_app";
