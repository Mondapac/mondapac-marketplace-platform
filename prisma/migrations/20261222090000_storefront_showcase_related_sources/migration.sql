SET lock_timeout = '5s';

-- Related products on the product page (design v2, phase 1 PR 2): the sources related to the open
-- product, "similar", "same brand", "same seller" and "bought together". Search fills them only for
-- the product a buyer has open; the rule that such a showcase stands only on the product page is
-- the application's (page save and publish, showcase publish), like the old shelf's pairing rule.
-- Only the source kind of a version's settings is stored here; nothing about any buyer.
ALTER TABLE "storefront"."showcase_versions"
  DROP CONSTRAINT "showcase_versions_source_kind_check",
  ADD CONSTRAINT "showcase_versions_source_kind_check" CHECK ("source_kind" IN (
    'specials', 'bestsellers', 'new-arrivals', 'top-rated', 'category', 'brand', 'seller',
    'chosen', 'page-context', 'bestselling', 'subcategories', 'for-you', 'recently-viewed',
    'similar', 'same-brand', 'same-seller', 'bought-together'));
