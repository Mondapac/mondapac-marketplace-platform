-- Reverses 20261225177020_promotions_pending_referral_credits_index. One statement, alone in its
-- file: DROP INDEX CONCURRENTLY cannot run inside a transaction block, and the reversibility check
-- sends a down file as one query, so there is no SET lock_timeout here.
DROP INDEX CONCURRENTLY "promotions"."credit_issuances_pending_referral_idx";
