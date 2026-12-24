-- Reverses 20261225080000_storefront_slider_page_previews. A link made in the slider editor that
-- was not opened yet then shows its page as the page preview does, without the slider's draft.
SET lock_timeout = '5s';

ALTER TABLE "storefront"."page_previews" DROP CONSTRAINT "page_previews_slider_check";
ALTER TABLE "storefront"."page_previews" DROP CONSTRAINT "page_previews_market_id_slider_id_slider_version_fkey";
DROP INDEX "storefront"."page_previews_market_id_slider_id_slider_version_idx";
ALTER TABLE "storefront"."page_previews" DROP COLUMN "slider_version", DROP COLUMN "slider_id";
