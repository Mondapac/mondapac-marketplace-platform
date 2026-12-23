-- Reverses 20261223190000_storefront_search_settings.
-- Development and CI only: the site search settings and their history are lost. The published
-- navigation still holds the list that was copied.
DROP TABLE "storefront"."search_settings_versions";
