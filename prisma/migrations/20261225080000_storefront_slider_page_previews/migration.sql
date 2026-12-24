-- Preview page in the slider editor (slider design v5, section 6): a page preview link may also
-- name one saved version of one slider, and the page is then drawn with it. Both columns or
-- neither; older links have neither. The rest of the link (hash only, 15 minutes, one use, no
-- delete) is unchanged, and so are the grants: INSERT and SELECT cover the table, and UPDATE stays
-- on redeemed_at only.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- AlterTable
ALTER TABLE "storefront"."page_previews"
  ADD COLUMN "slider_id" UUID,
  ADD COLUMN "slider_version" INTEGER;

-- CreateIndex: serves the foreign key to slider_versions.
CREATE INDEX "page_previews_market_id_slider_id_slider_version_idx" ON "storefront"."page_previews"("market_id", "slider_id", "slider_version");

-- AddForeignKey
ALTER TABLE "storefront"."page_previews" ADD CONSTRAINT "page_previews_market_id_slider_id_slider_version_fkey" FOREIGN KEY ("market_id", "slider_id", "slider_version") REFERENCES "storefront"."slider_versions"("market_id", "slider_id", "version") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written: a slider and its version together (a half-filled key would skip the foreign key).
ALTER TABLE "storefront"."page_previews"
  ADD CONSTRAINT "page_previews_slider_check" CHECK (("slider_id" IS NULL) = ("slider_version" IS NULL));
