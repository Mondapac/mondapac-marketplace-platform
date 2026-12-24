-- The recorded reasons and notes of rejected promotions are lost.
SET lock_timeout = '5s';

REVOKE UPDATE ("rejection_note", "rejection_reason") ON TABLE "promotions"."promotion_reviews" FROM "mondapac_app";

ALTER TABLE "promotions"."promotion_reviews"
  DROP CONSTRAINT "promotion_reviews_rejection_note_check",
  DROP CONSTRAINT "promotion_reviews_rejection_reason_check",
  DROP COLUMN "rejection_note",
  DROP COLUMN "rejection_reason";
