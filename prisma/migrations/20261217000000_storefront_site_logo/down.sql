-- Reverses 20261217000000_storefront_site_logo.
-- Development and CI only: the site logo settings and pictures are lost (their files stay in the object store).
REVOKE SELECT, INSERT ON TABLE "storefront"."site_logo_settings" FROM "mondapac_app";
REVOKE SELECT, INSERT ON TABLE "storefront"."site_logo_renditions" FROM "mondapac_app";
REVOKE SELECT, INSERT ON TABLE "storefront"."site_logo_images" FROM "mondapac_app";
DROP TABLE "storefront"."site_logo_settings";
DROP TABLE "storefront"."site_logo_renditions";
DROP TABLE "storefront"."site_logo_images";
