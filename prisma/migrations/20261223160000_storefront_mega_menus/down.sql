-- Reverses 20261223160000_storefront_mega_menus.
-- Development and CI only: every mega menu and its versions are lost.
SET lock_timeout = '5s';
ALTER TABLE "storefront"."mega_menus"
  DROP CONSTRAINT "mega_menus_market_id_id_published_version_fkey";
DROP TABLE "storefront"."mega_menu_versions";
DROP TABLE "storefront"."mega_menus";
