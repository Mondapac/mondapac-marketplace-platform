-- Reverses 20261206170000_reviews_quick_tags. The tags buyers chose are dropped with the column;
-- the counts are rebuilt data.
SET lock_timeout = '5s';

DROP TABLE "reviews"."tag_counts";

REVOKE UPDATE ("tags") ON TABLE "reviews"."product_reviews" FROM "mondapac_app";

ALTER TABLE "reviews"."product_reviews"
  DROP CONSTRAINT "product_reviews_tags_check",
  DROP COLUMN "tags";
