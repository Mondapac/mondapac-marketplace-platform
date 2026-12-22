SET lock_timeout = '5s';

-- Reverts 20261222090000_storefront_showcase_related_sources. A version that uses a related source
-- cannot stay: the old check refuses it, so the down migration fails while one exists.
-- Runbook: before a down, archive or re-source every showcase whose draft or live version has
-- source_kind 'similar', 'same-brand', 'same-seller' or 'bought-together'; published versions are
-- final, so those rows block the down until a restore from backup. A related source kept only as a
-- fallback lives in the version's settings, not in source_kind: the old API refuses such settings
-- on read (the showcase is then not served), so re-source those as well.
ALTER TABLE "storefront"."showcase_versions"
  DROP CONSTRAINT "showcase_versions_source_kind_check",
  ADD CONSTRAINT "showcase_versions_source_kind_check" CHECK ("source_kind" IN (
    'specials', 'bestsellers', 'new-arrivals', 'top-rated', 'category', 'brand', 'seller',
    'chosen', 'page-context', 'bestselling', 'subcategories', 'for-you', 'recently-viewed'));
