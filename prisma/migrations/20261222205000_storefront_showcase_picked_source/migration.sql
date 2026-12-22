SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- Related products phase 5: the showcase source "picked", the related products an admin picked for
-- the open product (catalog.product_links, read by search through catalog's facade). Like the other
-- related sources it is filled only for the product a buyer has open and stands only on the
-- product page (the application's rule). Only the source kind of a version's settings is stored.
ALTER TABLE "storefront"."showcase_versions"
  DROP CONSTRAINT "showcase_versions_source_kind_check",
  ADD CONSTRAINT "showcase_versions_source_kind_check" CHECK ("source_kind" IN (
    'specials', 'bestsellers', 'new-arrivals', 'top-rated', 'category', 'brand', 'seller',
    'chosen', 'page-context', 'bestselling', 'subcategories', 'for-you', 'recently-viewed',
    'similar', 'same-brand', 'same-seller', 'bought-together', 'picked'));
