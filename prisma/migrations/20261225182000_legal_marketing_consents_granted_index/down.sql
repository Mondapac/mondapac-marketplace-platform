-- Reverses 20261225182000_legal_marketing_consents_granted_index. One statement, alone in its
-- file: DROP INDEX CONCURRENTLY cannot run inside a transaction block, and the reversibility check
-- sends a down file as one query, so there is no SET lock_timeout here.
DROP INDEX CONCURRENTLY "legal"."marketing_consents_granted_changed_at_idx";
