-- Brands upgrade PR 3.1 (design admin/brands-upgrade v3 sections 5 and 10, owner «ساخت» 23 Dec
-- 2026): the short description in every language of the Market, the search texts, and the focus
-- point of the header picture. Only adds: the running release keeps working with the defaults.
--  1. `brands`: the language of the source text and when it last changed, the three search fields
--     and the focus point. Every brand made so far was written in English (`summary_locale` 'en').
--  2. `brand_texts`: one row per brand and further language.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- AlterTable
ALTER TABLE "catalog"."brands" ADD COLUMN     "header_focus_x" SMALLINT NOT NULL DEFAULT 50,
ADD COLUMN     "header_focus_y" SMALLINT NOT NULL DEFAULT 50,
ADD COLUMN     "seo_description" TEXT,
ADD COLUMN     "seo_noindex" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "seo_title" TEXT,
ADD COLUMN     "summary_changed_at" TIMESTAMPTZ(6),
ADD COLUMN     "summary_locale" TEXT NOT NULL DEFAULT 'en';

-- CreateTable
CREATE TABLE "catalog"."brand_texts" (
    "brand_id" UUID NOT NULL,
    "locale" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "source_fingerprint" TEXT NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID NOT NULL,

    CONSTRAINT "brand_texts_pkey" PRIMARY KEY ("brand_id","locale")
);

-- AddForeignKey
ALTER TABLE "catalog"."brand_texts" ADD CONSTRAINT "brand_texts_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "catalog"."brands"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written from here. The search texts have the limits of a category's.
ALTER TABLE "catalog"."brands"
  ADD CONSTRAINT "brands_header_focus_check"
    CHECK ("header_focus_x" BETWEEN 0 AND 100 AND "header_focus_y" BETWEEN 0 AND 100),
  ADD CONSTRAINT "brands_seo_title_check"
    CHECK ("seo_title" IS NULL OR ("seo_title" = btrim("seo_title") AND length("seo_title") BETWEEN 1 AND 60)),
  ADD CONSTRAINT "brands_seo_description_check"
    CHECK ("seo_description" IS NULL OR ("seo_description" = btrim("seo_description") AND length("seo_description") BETWEEN 1 AND 160)),
  ADD CONSTRAINT "brands_summary_locale_check"
    CHECK ("summary_locale" ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$');
ALTER TABLE "catalog"."brand_texts"
  ADD CONSTRAINT "brand_texts_locale_check"
    CHECK ("locale" ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$'),
  ADD CONSTRAINT "brand_texts_summary_check"
    CHECK ("summary" = btrim("summary") AND length("summary") BETWEEN 1 AND 1000),
  ADD CONSTRAINT "brand_texts_source_fingerprint_check"
    CHECK ("source_fingerprint" ~ '^[0-9a-f]{64}$');

-- The source language of a brand never changes, so `summary_locale` is written at insert only.
GRANT UPDATE ("header_focus_x", "header_focus_y", "seo_description", "seo_noindex", "seo_title", "summary_changed_at")
  ON TABLE "catalog"."brands" TO "mondapac_app";
GRANT SELECT, INSERT, DELETE ON TABLE "catalog"."brand_texts" TO "mondapac_app";
GRANT UPDATE ("source_fingerprint", "summary", "updated_at", "updated_by")
  ON TABLE "catalog"."brand_texts" TO "mondapac_app";
