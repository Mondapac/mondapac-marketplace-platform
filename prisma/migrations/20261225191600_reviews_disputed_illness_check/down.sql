-- Reverts 20261225191600_reviews_disputed_illness_check. The reviews that wait stay held, in the
-- Held tab; only the time their check is due is lost. The column takes its CHECK, index and grant.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

REVOKE UPDATE ("reason_code") ON TABLE "reviews"."review_reports" FROM "mondapac_app";
DROP INDEX "reviews"."product_reviews_check_due_idx";
ALTER TABLE "reviews"."product_reviews"
  DROP CONSTRAINT "product_reviews_check_due_at_check",
  DROP COLUMN "check_due_at";
