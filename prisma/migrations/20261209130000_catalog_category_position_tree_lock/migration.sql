-- A row inserted without a position (or with -1) is numbered by the database, last among its
-- siblings (20261103100000). That trigger took only its own advisory lock per sibling set, but the
-- category editor numbers a move, merge or archive in the application, from the tree it read
-- under the Market's tree lock (the `category_trees` row, held from `bumpTreeVersion` to commit).
-- The two did not wait for each other: a seed or raw insert numbered a new root from the committed
-- rows only, beside an editor unit that had just moved a category to the same place, and one of
-- them failed on the unique (market, parent, position) key (CI main 1581071, 9 Dec 2026,
-- "Key (market_id, parent_id, position)=(ZZ, null, 6) already exists").
-- Now the trigger takes the tree lock first, as every editor write does: a numbered insert waits
-- for an open editor unit and then counts its rows, and an editor unit waits for an open insert.
-- The order is the editor's (tree row, then the sibling advisory lock), so the two cannot
-- deadlock; the seed already takes the tree row in the same unit right after its insert. The row
-- is created first when the Market has none yet, as PrismaPlatformCategoryRepository.treeVersion
-- does (version 1). SECURITY INVOKER as before: `mondapac_app` may INSERT the tree row and UPDATE
-- its `version`, which is what FOR UPDATE needs; the grants do not change.
-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

CREATE OR REPLACE FUNCTION "catalog"."platform_categories_default_position"() RETURNS trigger
  LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  INSERT INTO "catalog"."category_trees" ("market_id", "tenant_id", "version")
    VALUES (NEW."market_id", NEW."tenant_id", 1)
    ON CONFLICT ("market_id") DO NOTHING;
  PERFORM 1 FROM "catalog"."category_trees" t WHERE t."market_id" = NEW."market_id" FOR UPDATE;
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'catalog.platform_categories.position/' || NEW."market_id" || '/' || coalesce(NEW."parent_id"::text, ''), 0));
  SELECT coalesce(max(c."position"), -1) + 1 INTO NEW."position"
    FROM "catalog"."platform_categories" c
   WHERE c."market_id" = NEW."market_id" AND c."parent_id" IS NOT DISTINCT FROM NEW."parent_id";
  RETURN NEW;
END; $$;
