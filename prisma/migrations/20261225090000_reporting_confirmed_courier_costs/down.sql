-- Reverses 20261225090000_reporting_confirmed_courier_costs. What the invoices billed is lost here and
-- stays in shipping. A confirmed cost goes back to its estimate; the fees keep what an invoice billed
-- until the nightly reconcile or an event reads the delivery again.
SET lock_timeout = '5s';

DROP TABLE "reporting"."courier_invoices";

ALTER TABLE "reporting"."delivery_costs"
  DROP CONSTRAINT "delivery_costs_invoice_check",
  DROP CONSTRAINT "delivery_costs_result_check",
  DROP CONSTRAINT "delivery_costs_cost_status_check";

UPDATE "reporting"."delivery_costs"
SET "cost_status" = 'estimate',
    "courier_price_amount" = "courier_estimate_amount",
    "cost_amount" = "courier_estimate_amount" + "fees_amount",
    "result_amount" = "buyer_paid_amount" - "courier_estimate_amount" - "fees_amount"
      - "credited_by_mistake_amount"
WHERE "cost_status" = 'confirmed' OR ("cost_status" = 'estimate' AND "invoice_other_amount" <> 0);

ALTER TABLE "reporting"."delivery_costs"
  DROP COLUMN "courier_estimate_amount",
  DROP COLUMN "invoice_other_amount",
  DROP COLUMN "disputed_charges",
  DROP COLUMN "disputed_amount";

ALTER TABLE "reporting"."delivery_costs"
  ADD CONSTRAINT "delivery_costs_cost_status_check" CHECK (
    "cost_status" IN ('estimate', 'unknown', 'waiting', 'not-counted', 'not-recorded')),
  ADD CONSTRAINT "delivery_costs_result_check" CHECK (
    CASE WHEN "cost_status" = 'estimate' THEN
      "courier_price_amount" IS NOT NULL
      AND "cost_amount" IS NOT NULL
      AND "result_amount" IS NOT NULL
      AND "cost_amount" = "courier_price_amount" + "fees_amount"
      AND "result_amount" = "buyer_paid_amount" - "cost_amount" - "credited_by_mistake_amount"
    ELSE
      "courier_price_amount" IS NULL AND "cost_amount" IS NULL AND "result_amount" IS NULL
    END);
