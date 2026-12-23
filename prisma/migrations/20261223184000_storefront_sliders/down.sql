-- Reverses 20261223184000_storefront_sliders.
-- Development and CI only: every slider, its versions and its switches are lost.
SET lock_timeout = '5s';
ALTER TABLE "storefront"."sliders"
  DROP CONSTRAINT "sliders_market_id_id_published_version_fkey";
DROP TABLE "storefront"."slider_images";
DROP TABLE "storefront"."slider_slide_states";
DROP TABLE "storefront"."slider_versions";
DROP TABLE "storefront"."sliders";
