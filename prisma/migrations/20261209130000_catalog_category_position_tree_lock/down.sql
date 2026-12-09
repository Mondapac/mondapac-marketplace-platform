-- Reverses 20261209130000_catalog_category_position_tree_lock: the numbering trigger takes only
-- its sibling advisory lock again (20261103100000). No data changes; a tree row the new function
-- created stays, as the editor would have created it.
-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

CREATE OR REPLACE FUNCTION "catalog"."platform_categories_default_position"() RETURNS trigger
  LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'catalog.platform_categories.position/' || NEW."market_id" || '/' || coalesce(NEW."parent_id"::text, ''), 0));
  SELECT coalesce(max(c."position"), -1) + 1 INTO NEW."position"
    FROM "catalog"."platform_categories" c
   WHERE c."market_id" = NEW."market_id" AND c."parent_id" IS NOT DISTINCT FROM NEW."parent_id";
  RETURN NEW;
END; $$;
