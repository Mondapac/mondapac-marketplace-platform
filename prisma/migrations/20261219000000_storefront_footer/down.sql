-- Reverses 20261219000000_storefront_footer.
-- Development and CI only: the footer history is lost and buyers see the built-in footer again.
REVOKE SELECT, INSERT ON TABLE "storefront"."footer_versions" FROM "mondapac_app";
DROP TABLE "storefront"."footer_versions";
