-- Reverses 20261217120000_storefront_appearance_look.
-- Development and CI only: the appearance history is lost and customers who kept a custom palette lose that choice.
UPDATE "identity"."accounts" SET "storefront_palette" = NULL WHERE "storefront_palette" ~ '^P[1-8]$';
ALTER TABLE "identity"."accounts" DROP CONSTRAINT "accounts_storefront_palette_check";
ALTER TABLE "identity"."accounts"
  ADD CONSTRAINT "accounts_storefront_palette_check"
    CHECK ("storefront_palette" IS NULL OR "storefront_palette" IN ('A', 'B', 'C', 'D'));
REVOKE SELECT, INSERT ON TABLE "storefront"."appearance_settings" FROM "mondapac_app";
DROP TABLE "storefront"."appearance_settings";
