-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- CreateIndex. The open coupons that end soon (marketing plan PR 5.4, the automatic email about a
-- coupon that ends): a job reads them every few minutes. Partial: a cancelled coupon, one of a test
-- and one without its own end are never read this way. CONCURRENTLY: the table holds rows, so the
-- build takes no write lock; it is alone in its file because it cannot run inside a transaction.
CREATE INDEX CONCURRENTLY "promotion_coupon_grants_open_ends_at_idx" ON "promotions"."promotion_coupon_grants" ("market_id", "ends_at") WHERE "cancelled_at" IS NULL AND NOT "test_mode" AND "ends_at" IS NOT NULL;
