-- Reverses 20261224110000_storefront_popup_ends_with_offer: which versions were to end with their
-- offer is lost; the end each approved popup has stays on `popups.ends_at`.
SET lock_timeout = '5s';

ALTER TABLE "storefront"."popup_versions"
  DROP CONSTRAINT "popup_versions_ends_with_offer_check",
  DROP COLUMN "ends_with_offer";
