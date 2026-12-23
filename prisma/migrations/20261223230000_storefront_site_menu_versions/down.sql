-- Reverses 20261223230000_storefront_site_menu_versions.
-- Development and CI only: the versions are lost and both menus are read from the navigation page.
SET lock_timeout = '5s';
DROP TABLE "storefront"."site_menu_versions";
