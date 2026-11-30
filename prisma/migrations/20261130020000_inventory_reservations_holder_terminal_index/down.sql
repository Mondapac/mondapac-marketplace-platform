-- Reverses 20261130020000_inventory_reservations_holder_terminal_index. One statement, alone in its
-- file: DROP INDEX CONCURRENTLY cannot run inside a transaction block, and the reversibility check
-- sends a down file as one query, so there is no SET lock_timeout here.
DROP INDEX CONCURRENTLY "inventory"."reservations_market_id_holder_terminal_idx";
