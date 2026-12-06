-- Reverses 20261206000000_reviews_settings_more. Refused while a seller rating has an unanswered
-- question: the old columns cannot hold it, and an answer is never made up.
SET lock_timeout = '5s';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "reviews"."seller_ratings" WHERE "as_described" IS NULL OR "arrived_ok" IS NULL) THEN
    RAISE EXCEPTION 'reviews.seller_ratings holds unanswered questions; the down migration would lose them';
  END IF;
END $$;

REVOKE UPDATE ("as_described_answered", "arrived_ok_answered") ON TABLE "reviews"."rating_summaries" FROM "mondapac_app";

ALTER TABLE "reviews"."rating_summaries"
  DROP CONSTRAINT "rating_summaries_seller_columns_check",
  DROP COLUMN "as_described_answered",
  DROP COLUMN "arrived_ok_answered",
  ADD CONSTRAINT "rating_summaries_seller_columns_check" CHECK (
    CASE "subject_kind"
      WHEN 'product' THEN "rated_seller_orders" = 0 AND "satisfied_count" = 0 AND "as_described_yes" = 0 AND "arrived_ok_yes" = 0
      ELSE "rated_seller_orders" = "count"
        AND "satisfied_count" BETWEEN 0 AND "count"
        AND "as_described_yes" BETWEEN 0 AND "count"
        AND "arrived_ok_yes" BETWEEN 0 AND "count"
        AND "satisfied_count" = "histogram_4" + "histogram_5"
    END);

ALTER TABLE "reviews"."seller_ratings"
  DROP CONSTRAINT "seller_ratings_reason_check",
  ALTER COLUMN "as_described" SET NOT NULL,
  ALTER COLUMN "arrived_ok" SET NOT NULL,
  ADD CONSTRAINT "seller_ratings_reason_check" CHECK ("reason_code" IS NULL OR ("arrived_ok" = false AND "reason_code" IN ('damaged', 'missing-items', 'temperature', 'other')));

REVOKE ALL ON TABLE "settings"."reviews_blocked_words" FROM "mondapac_app";
DROP TABLE "settings"."reviews_blocked_words";
DROP FUNCTION "settings"."reviews_blocked_words_guard_update"();
