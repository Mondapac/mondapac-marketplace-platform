-- The lawyer's answer 15 (26 December 2026): a review that describes an illness, and that the shop
-- says is not true, is hidden (`held`) until a moderator has checked it. The review keeps the time
-- the check is due, worked out from the Market's setting when it is hidden. NULL: no such dispute, as
-- on every existing review.
--
-- Nullable without a default, so the table is not rewritten; the CHECK is added NOT VALID and then
-- validated (data design 9.3), and every existing row holds NULL.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- AlterTable
ALTER TABLE "reviews"."product_reviews" ADD COLUMN "check_due_at" TIMESTAMPTZ(6);

-- Hand-written: only a held review waits for a check.
ALTER TABLE "reviews"."product_reviews"
  ADD CONSTRAINT "product_reviews_check_due_at_check"
  CHECK ("check_due_at" IS NULL OR "status" = 'held') NOT VALID;
ALTER TABLE "reviews"."product_reviews" VALIDATE CONSTRAINT "product_reviews_check_due_at_check";

-- The queue's count and its overdue part; empty but for the few reviews that wait.
CREATE INDEX "product_reviews_check_due_idx"
  ON "reviews"."product_reviews" ("market_id", "check_due_at")
  WHERE "check_due_at" IS NOT NULL;

-- Grants. An account has one report per review, so its dispute may replace the reason of an earlier
-- report (its status could already change).
GRANT UPDATE ("check_due_at") ON TABLE "reviews"."product_reviews" TO "mondapac_app";
GRANT UPDATE ("reason_code") ON TABLE "reviews"."review_reports" TO "mondapac_app";
