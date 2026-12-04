-- Reverses 20261204000200_ordering_order_pickup_ready_index. One statement, alone in its file (see
-- the reverse of 20261204000100).
DROP INDEX CONCURRENTLY "ordering"."orders_market_id_oldest_pickup_ready_at_id_idx";
