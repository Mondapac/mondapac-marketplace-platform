-- CreateIndex. Hand-written partial index for the grant job (marketing plan PR 3.3): the referral
-- credits a stopped run left waiting for the wallet, oldest first. CONCURRENTLY: every cashback
-- inserts and settles in promotions.credit_issuances, so the build takes no write lock; it is alone in
-- its file because it cannot run inside a transaction.
CREATE INDEX CONCURRENTLY "credit_issuances_pending_referral_idx" ON "promotions"."credit_issuances" ("market_id", "created_at", "id") WHERE "status" = 'PENDING' AND "source_kind" = 'REFERRAL';
