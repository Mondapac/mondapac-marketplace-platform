-- Shipments, "Cost over cap": a seller order whose delivery went to a more expensive fleet than the
-- buyer was charged for, past the Market's cap. Set once from `shipping.delivery-fallback-over-cap.v1`
-- (the same event that raises the admin notice), so the Shipments list, its counts and filters stay
-- on this one table with no cross-schema read. A separate column, not a `delivery_attention` value:
-- it is not a courier problem.
ALTER TABLE "ordering"."seller_orders" ADD COLUMN "fallback_over_cap_at" TIMESTAMPTZ(6);
GRANT UPDATE ("fallback_over_cap_at") ON TABLE "ordering"."seller_orders" TO "mondapac_app";
