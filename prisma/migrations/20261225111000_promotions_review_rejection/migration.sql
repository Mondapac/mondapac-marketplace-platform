-- Why an admin rejected a seller's promotion, and an optional note to the seller (marketing plan
-- PR 0.5). Both are NULL on open and approved entries, and on entries rejected before this change.
SET lock_timeout = '5s';

-- AlterTable
ALTER TABLE "promotions"."promotion_reviews" ADD COLUMN     "rejection_note" TEXT,
ADD COLUMN     "rejection_reason" TEXT;

-- Hand-written: the closed list of reasons, a reason only on a rejected entry, a note only beside a
-- reason, and "other" always explained.
ALTER TABLE "promotions"."promotion_reviews"
  ADD CONSTRAINT "promotion_reviews_rejection_reason_check" CHECK (
    "rejection_reason" IS NULL
    OR ("status" = 'REJECTED' AND "rejection_reason" IN (
      'MISLEADING', 'DISCOUNT_TOO_HIGH', 'WRONG_PRODUCTS', 'NAME_OR_TEXT', 'OTHER'))),
  ADD CONSTRAINT "promotion_reviews_rejection_note_check" CHECK (
    ("rejection_note" IS NULL
      OR ("rejection_reason" IS NOT NULL AND char_length("rejection_note") BETWEEN 1 AND 500))
    AND ("rejection_reason" IS DISTINCT FROM 'OTHER' OR "rejection_note" IS NOT NULL));

-- Hand-written: the API writes them when it decides an entry (its UPDATE grant is per column).
GRANT UPDATE ("rejection_note", "rejection_reason") ON TABLE "promotions"."promotion_reviews" TO "mondapac_app";
