-- Reverses 20261225182010_promotions_coupon_grants_open_ends_at_index. One statement, alone in its
-- file: DROP INDEX CONCURRENTLY cannot run inside a transaction block, and the reversibility check
-- sends a down file as one query, so there is no SET lock_timeout here.
DROP INDEX CONCURRENTLY "promotions"."promotion_coupon_grants_open_ends_at_idx";
