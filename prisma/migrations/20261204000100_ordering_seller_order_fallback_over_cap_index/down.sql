-- Reverses 20261204000100_ordering_seller_order_fallback_over_cap_index. One statement, alone in its
-- file: DROP INDEX CONCURRENTLY cannot run inside a transaction block.
DROP INDEX CONCURRENTLY "ordering"."seller_orders_market_id_fallback_over_cap_idx";
