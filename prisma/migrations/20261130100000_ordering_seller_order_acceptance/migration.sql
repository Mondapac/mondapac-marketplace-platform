-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Seller accept flow, phase 1 (owner decisions of 30 Nov 2026): after payment each seller order
-- waits for its seller to accept or reject it. `accepted_at` is written once by the seller's
-- Accept (or at payment where the Market's acceptance step is off); `accept_by` is the deadline,
-- fixed at payment from the Market's rules in the seller's zone. Ready needs the acceptance.
-- Adding nullable columns is a catalogue change only.
ALTER TABLE "ordering"."seller_orders"
  ADD COLUMN "accepted_at" TIMESTAMPTZ(6),
  ADD COLUMN "accept_by" TIMESTAMPTZ(6);

-- Every seller order paid before the step existed counts as accepted at payment, so its seller can
-- still mark it ready (and the CHECK below holds for the ready ones). Unpaid ones stay null.
UPDATE "ordering"."seller_orders"
   SET "accepted_at" = "paid_at"
 WHERE "paid_at" IS NOT NULL
   AND "accepted_at" IS NULL;

-- Accepted and the deadline only once paid (the confirming unit writes `paid_at` first); the
-- deadline never before the payment; ready only once accepted. Added NOT VALID (no scan under the
-- ACCESS EXCLUSIVE lock) and validated next, under a lock that lets writes through.
ALTER TABLE "ordering"."seller_orders"
  ADD CONSTRAINT "seller_orders_accepted_check" CHECK (
    "accepted_at" IS NULL OR "paid_at" IS NOT NULL) NOT VALID,
  ADD CONSTRAINT "seller_orders_accept_by_check" CHECK (
    "accept_by" IS NULL OR ("paid_at" IS NOT NULL AND "accept_by" >= "paid_at")) NOT VALID,
  ADD CONSTRAINT "seller_orders_ready_accepted_check" CHECK (
    "ready_at" IS NULL OR "accepted_at" IS NOT NULL) NOT VALID;
ALTER TABLE "ordering"."seller_orders" VALIDATE CONSTRAINT "seller_orders_accepted_check";
ALTER TABLE "ordering"."seller_orders" VALIDATE CONSTRAINT "seller_orders_accept_by_check";
ALTER TABLE "ordering"."seller_orders" VALIDATE CONSTRAINT "seller_orders_ready_accepted_check";

-- Grants. The API writes both: at payment, and the seller's Accept.
GRANT UPDATE ("accepted_at", "accept_by") ON TABLE "ordering"."seller_orders" TO "mondapac_app";
