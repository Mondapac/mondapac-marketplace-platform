-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- CreateIndex. Who agreed to marketing email lately (marketing plan PR 5.4, the automatic welcome
-- email): a job reads the consents given in the last three days every few minutes. Partial: a
-- withdrawn consent is never read this way. CONCURRENTLY: the table holds rows, so the build takes
-- no write lock; it is alone in its file because it cannot run inside a transaction.
CREATE INDEX CONCURRENTLY "marketing_consents_granted_changed_at_idx" ON "legal"."marketing_consents" ("market_id", "channel", "changed_at") WHERE "granted";
