-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- CreateIndex. The 5B cool-down check on every reserve (anti-hoarding gap 5): one holder's released
-- and expired reservations of the last 48 hours. Partial, so live and committed reservations stay
-- out of it; release_cause is left out so the index serves whichever causes the rule counts.
-- CONCURRENTLY: inventory.reservations holds rows, so the build takes no write lock; it is alone in
-- its file because it cannot run inside a transaction.
CREATE INDEX CONCURRENTLY "reservations_market_id_holder_terminal_idx" ON "inventory"."reservations" ("market_id", "holder_account_id", "status_changed_at") WHERE "status" IN ('released', 'expired');
