SET lock_timeout = '5s';
-- Catalog: photo studio phase 3e. Copied photos across sellers: the same picture checked earlier
-- on another seller's product. Found by the 64-bit difference hash (1c) through index bands, and
-- kept on the later photo's quality row as a hint for the admin (never shown to a seller).

-- AlterTable
ALTER TABLE "catalog"."product_image_quality" ADD COLUMN     "copied_from_image_id" UUID,
ADD COLUMN     "copied_from_product_id" UUID,
ADD COLUMN     "dhash_bands" INTEGER[] DEFAULT ARRAY[]::INTEGER[];

-- CreateIndex
CREATE INDEX "product_image_quality_dhash_bands_idx" ON "catalog"."product_image_quality" USING GIN ("dhash_bands");

-- Hand-written checks. The two hints go together and never name the photo itself; the bands are
-- at most five values (quality-checks.ts `dhashBands`: band * 8192 + its 12 or 13 bits).
ALTER TABLE "catalog"."product_image_quality"
  ADD CONSTRAINT "product_image_quality_dhash_bands_check" CHECK ("dhash_bands" IS NOT NULL AND cardinality("dhash_bands") <= 5 AND 0 < ALL ("dhash_bands") AND 40960 > ALL ("dhash_bands")),
  ADD CONSTRAINT "product_image_quality_copied_check" CHECK (("copied_from_image_id" IS NULL) = ("copied_from_product_id" IS NULL) AND "copied_from_image_id" IS DISTINCT FROM "image_id");

-- The bands of the rows written before this migration, computed as `dhashBands` does: five bands
-- of 13, 13, 13, 13 and 12 bits from the most significant bit, leaving out a band that is all
-- clear or all set, and none at all for a plain fingerprint (fewer than 8 set or clear bits).
-- The rows are insert-only (no_update trigger): it is paused for this one statement. Copies are
-- looked for only from now on (a photo checked before keeps no hint).
ALTER TABLE "catalog"."product_image_quality" DISABLE TRIGGER "product_image_quality_no_update";
UPDATE "catalog"."product_image_quality" AS q
SET "dhash_bands" = CASE
  WHEN bit_count(q."dhash") < 8 OR bit_count(q."dhash") > 56 THEN ARRAY[]::integer[]
  ELSE ARRAY(
    SELECT (b.band * 8192 + b.part)::integer
    FROM (
      SELECT t.band, ((('x' || encode(q."dhash", 'hex'))::bit(64)::bigint >> t.shift) & ((1::bigint << t.width) - 1))::integer AS part, ((1 << t.width) - 1) AS mask
      FROM (VALUES (0, 51, 13), (1, 38, 13), (2, 25, 13), (3, 12, 13), (4, 0, 12)) AS t(band, shift, width)
    ) AS b
    WHERE b.part <> 0 AND b.part <> b.mask
    ORDER BY b.band
  )
END;
ALTER TABLE "catalog"."product_image_quality" ENABLE TRIGGER "product_image_quality_no_update";
