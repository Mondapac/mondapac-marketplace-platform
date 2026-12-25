-- CreateIndex. Hand-written partial index for reporting's discount uses (marketing plan PR 0.8;
-- promotions.orders-with-discounts): the paid redemptions released in a window, which are few.
-- CONCURRENTLY: promotions.redemptions holds rows and takes writes at every checkout, so the build
-- takes no write lock; it is alone in its file because it cannot run inside a transaction.
CREATE INDEX CONCURRENTLY "redemptions_released_idx" ON "promotions"."redemptions" ("market_id", "released_at") WHERE "released_at" IS NOT NULL AND "confirmed_at" IS NOT NULL;
