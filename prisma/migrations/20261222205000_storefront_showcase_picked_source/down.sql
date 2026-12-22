SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- Reverts 20261222205000_storefront_showcase_picked_source. A version whose source_kind is
-- 'picked' cannot stay: the old check refuses it, so the down migration fails while one exists.
-- Runbook: before a down, archive or re-source every showcase whose draft or live version uses
-- 'picked'; published versions are final, so those rows block the down until a restore from
-- backup. A 'picked' fallback lives in the version's settings: re-source those as well.
ALTER TABLE "storefront"."showcase_versions"
  DROP CONSTRAINT "showcase_versions_source_kind_check",
  ADD CONSTRAINT "showcase_versions_source_kind_check" CHECK ("source_kind" IN (
    'specials', 'bestsellers', 'new-arrivals', 'top-rated', 'category', 'brand', 'seller',
    'chosen', 'page-context', 'bestselling', 'subcategories', 'for-you', 'recently-viewed',
    'similar', 'same-brand', 'same-seller', 'bought-together'));
