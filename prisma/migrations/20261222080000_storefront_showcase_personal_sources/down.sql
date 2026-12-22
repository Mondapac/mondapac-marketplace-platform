SET lock_timeout = '5s';

-- Reverts 20261222080000_storefront_showcase_personal_sources. A version that uses a personal
-- source cannot stay: the old check refuses it, so the down migration fails while one exists.
ALTER TABLE "storefront"."showcase_versions"
  DROP CONSTRAINT "showcase_versions_source_kind_check",
  ADD CONSTRAINT "showcase_versions_source_kind_check" CHECK ("source_kind" IN (
    'specials', 'bestsellers', 'new-arrivals', 'top-rated', 'category', 'brand', 'seller',
    'chosen', 'page-context', 'bestselling', 'subcategories'));
