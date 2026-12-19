-- Brands v2, phase 3 PR 1 (design admin/brands v2 section 5.1, owner «ساخت» 19 Dec 2026): the
-- Unlinked names page.
--  1. `products.brand_text` and `brand_text_key`: the published `brand` text, tidied as a publish
--     tidies it, and its near-duplicate key. Until today the text lived only inside the published
--     revision's JSON, so a product whose text named no brand (`brand_id` null) could not be found
--     without reading every revision. The publish writes both with `brand_id` from now on; the
--     backfill below fills them for every product published today.
--  2. `ignored_brand_names`: the texts an admin chose to leave unlinked in a Market ("No brand",
--     "Generic"); Stop ignoring deletes the row.
SET lock_timeout = '5s';
SET statement_timeout = '120s';

-- AlterTable
ALTER TABLE "catalog"."products" ADD COLUMN     "brand_text" VARCHAR(120),
ADD COLUMN     "brand_text_key" TEXT;

-- CreateTable
CREATE TABLE "catalog"."ignored_brand_names" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "name_key" TEXT NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "ignored_by_account_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "ignored_brand_names_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ignored_brand_names_market_id_name_key_key" ON "catalog"."ignored_brand_names"("market_id", "name_key");

-- CreateIndex
CREATE UNIQUE INDEX "ignored_brand_names_market_id_id_key" ON "catalog"."ignored_brand_names"("market_id", "id");

-- CreateIndex
CREATE INDEX "products_market_id_brand_text_key_idx" ON "catalog"."products"("market_id", "brand_text_key");

-- Hand-written checks. The text is stored tidy (no edge spaces, no runs of whitespace) and the key
-- is never empty; both or neither.
ALTER TABLE "catalog"."products"
  ADD CONSTRAINT "products_brand_text_check" CHECK (
    ("brand_text" IS NULL) = ("brand_text_key" IS NULL)
    AND ("brand_text" IS NULL OR (
      length("brand_text") BETWEEN 1 AND 120
      AND "brand_text" = btrim("brand_text")
      AND "brand_text" !~ '\s\s'
      AND length("brand_text_key") BETWEEN 1 AND 480)));
ALTER TABLE "catalog"."ignored_brand_names"
  ADD CONSTRAINT "ignored_brand_names_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "ignored_brand_names_name_key_check" CHECK (length("name_key") BETWEEN 1 AND 480),
  ADD CONSTRAINT "ignored_brand_names_name_check" CHECK (
    length("name") BETWEEN 1 AND 120 AND "name" = btrim("name"));

-- Backfill. The key matches the application's brandNameKey (catalog/domain/brand.ts) on letters
-- and digits, the same expression the brand migration used (20261030110000). A text that is
-- empty, longer than 120 characters or has no letter or digit is left null, as a publish does.
CREATE FUNCTION pg_temp.brand_text_name_key(name text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT regexp_replace(replace(lower(btrim(name)), '&', ' and '), '[^[:alnum:]]+', '', 'g')
$$;

WITH "published" AS (
  SELECT p."market_id", p."id",
         btrim(regexp_replace(r."attribute_values" ->> 'brand', '\s+', ' ', 'g')) AS "text"
    FROM "catalog"."products" p
    JOIN "catalog"."product_revisions" r
      ON r."market_id" = p."market_id" AND r."product_id" = p."id" AND r."id" = p."published_revision_id"
   WHERE jsonb_typeof(r."attribute_values" -> 'brand') = 'string'
)
UPDATE "catalog"."products" p
   SET "brand_text" = s."text", "brand_text_key" = pg_temp.brand_text_name_key(s."text")
  FROM "published" s
 WHERE p."market_id" = s."market_id" AND p."id" = s."id"
   AND length(s."text") BETWEEN 1 AND 120
   AND pg_temp.brand_text_name_key(s."text") <> '';

-- Migrations of one deploy share a session: drop the helper so a later one may define its own.
DROP FUNCTION pg_temp.brand_text_name_key(text);

GRANT UPDATE ("brand_text", "brand_text_key") ON TABLE "catalog"."products" TO "mondapac_app";
GRANT SELECT, INSERT, DELETE ON TABLE "catalog"."ignored_brand_names" TO "mondapac_app";
