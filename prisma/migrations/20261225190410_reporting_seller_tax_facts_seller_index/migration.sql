-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- CreateIndex. A seller's Dashboard adds up that seller's own sales of the last 12 months (tax section PR
-- 4.2). The index by day would read every seller's rows of the year for it. CONCURRENTLY: the table
-- holds rows, so the build takes no write lock; it is the only DDL of its file because it cannot run
-- inside a transaction.
-- If the build stops half way it leaves an INVALID index: drop it (down.sql), run
-- `prisma migrate resolve --rolled-back 20261225190410_reporting_seller_tax_facts_seller_index`, then
-- deploy again.
CREATE INDEX CONCURRENTLY "seller_tax_facts_market_id_seller_id_seller_day_idx" ON "reporting"."seller_tax_facts" ("market_id", "seller_id", "seller_day");
