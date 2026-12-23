-- Reverses 20261223170000_storefront_mega_menu_settings.
-- Development and CI only: the switch, the default menu and every page's menu are lost.
SET lock_timeout = '5s';
DROP TABLE "storefront"."mega_menu_assignments";
DROP TABLE "storefront"."mega_menu_settings";
