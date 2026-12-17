-- Reverses 20261217010000_storefront_seo_images.
-- Development and CI only: the images and choices are lost (their files stay in the object store).
REVOKE SELECT, INSERT ON TABLE "storefront"."site_icon_choices" FROM "mondapac_app";
REVOKE SELECT, INSERT ON TABLE "storefront"."seo_image_renditions" FROM "mondapac_app";
REVOKE SELECT, INSERT ON TABLE "storefront"."seo_images" FROM "mondapac_app";
DROP TABLE "storefront"."site_icon_choices";
DROP TABLE "storefront"."seo_image_renditions";
DROP TABLE "storefront"."seo_images";
