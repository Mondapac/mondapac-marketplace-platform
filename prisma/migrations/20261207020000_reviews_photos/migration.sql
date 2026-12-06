-- Reviews v2 phase 6: photos on reviews. A review carries up to three photos the buyer added; the
-- files are JPEG renditions the server wrote (the upload is never kept) under keys built by code
-- from the Market and the photo's id (CHECK). A photo that leaves is marked `deleting` at once (no
-- route serves it again) and the file sweep deletes its files, then its row. The public sees a
-- photo through its random `public_id` only, and only while its review is published.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE TABLE "reviews"."review_photos" (
  "id" UUID NOT NULL,
  "public_id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "market_id" VARCHAR(8) NOT NULL,
  "tenant_id" TEXT NOT NULL,
  "review_id" UUID NOT NULL,
  "status" TEXT NOT NULL,
  "width" INTEGER NOT NULL,
  "height" INTEGER NOT NULL,
  "large_key" TEXT NOT NULL,
  "thumb_key" TEXT NOT NULL,
  "large_bytes" INTEGER NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL,
  "deleting_at" TIMESTAMPTZ(6),
  CONSTRAINT "review_photos_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "review_photos_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  CONSTRAINT "review_photos_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  CONSTRAINT "review_photos_status_check" CHECK (
    ("status" = 'active' AND "deleting_at" IS NULL)
    OR ("status" = 'deleting' AND "deleting_at" IS NOT NULL)
  ),
  CONSTRAINT "review_photos_size_check" CHECK (
    "width" BETWEEN 1 AND 12000 AND "height" BETWEEN 1 AND 12000 AND "large_bytes" > 0
  ),
  -- The keys are the code's own: the Market, the photo's id and a closed size, nothing else.
  CONSTRAINT "review_photos_large_key_check" CHECK (
    "large_key" = 'review-photos/' || "market_id" || '/' || "id"::text || '/large'
  ),
  CONSTRAINT "review_photos_thumb_key_check" CHECK (
    "thumb_key" = 'review-photos/' || "market_id" || '/' || "id"::text || '/thumb'
  )
);

-- The public route finds a photo by its random id.
CREATE UNIQUE INDEX "review_photos_market_id_public_id_key"
  ON "reviews"."review_photos" ("market_id", "public_id");
-- A review's photos, oldest first (the review's own order).
CREATE INDEX "review_photos_market_id_review_id_created_at_idx"
  ON "reviews"."review_photos" ("market_id", "review_id", "created_at");
-- The file sweep's work: only the rows that are leaving.
CREATE INDEX "review_photos_deleting_idx"
  ON "reviews"."review_photos" ("market_id", "deleting_at")
  WHERE "status" = 'deleting';

ALTER TABLE "reviews"."review_photos"
  ADD CONSTRAINT "review_photos_market_id_review_id_fkey"
  FOREIGN KEY ("market_id", "review_id") REFERENCES "reviews"."product_reviews"("market_id", "id")
  ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Added and swept away, never edited, except the move to `deleting`.
GRANT SELECT, INSERT, DELETE ON TABLE "reviews"."review_photos" TO "mondapac_app";
GRANT UPDATE ("status", "deleting_at") ON TABLE "reviews"."review_photos" TO "mondapac_app";
