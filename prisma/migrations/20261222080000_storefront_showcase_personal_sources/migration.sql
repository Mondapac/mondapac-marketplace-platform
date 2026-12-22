SET lock_timeout = '5s';

-- Showcases phase 5: the personal product sources "for you" and "recently viewed". A personal
-- showcase's products are built for one buyer, with consent, by search's personal showcase route;
-- nothing personal is ever stored here, only the source kind of the version's settings.
ALTER TABLE "storefront"."showcase_versions"
  DROP CONSTRAINT "showcase_versions_source_kind_check",
  ADD CONSTRAINT "showcase_versions_source_kind_check" CHECK ("source_kind" IN (
    'specials', 'bestsellers', 'new-arrivals', 'top-rated', 'category', 'brand', 'seller',
    'chosen', 'page-context', 'bestselling', 'subcategories', 'for-you', 'recently-viewed'));
