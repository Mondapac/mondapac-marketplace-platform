-- Settings > Storefront > Site search (Menus upgrade design, section 8, PR 1.2): the site search
-- settings of the buyer site as one document per Market. `search_settings_versions` is
-- insert-only: every save appends the next version; the primary key refuses two admins writing
-- from the same version. The newest row is what buyers see (none: no popular searches).
SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "storefront"."search_settings_versions" (
    "market_id" VARCHAR(8) NOT NULL,
    "version" INTEGER NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "document" JSONB NOT NULL,
    "changed_at" TIMESTAMPTZ(6) NOT NULL,
    "changed_by" UUID NOT NULL,

    CONSTRAINT "search_settings_versions_pkey" PRIMARY KEY ("market_id","version")
);

-- Hand-written checks: closed lists and bounds (the use case validates the document itself).
-- 32 KiB is far above the largest valid document (about 3 KiB) and stops a runaway write.
ALTER TABLE "storefront"."search_settings_versions"
  ADD CONSTRAINT "search_settings_versions_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "search_settings_versions_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "search_settings_versions_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "search_settings_versions_document_check" CHECK (
    jsonb_typeof("document") = 'object' AND octet_length("document"::text) <= 32768);

-- One-time copy: the "Browse: popular and suggested" list buyers see today (the switched-on entries
-- of the slot `drawer-popular` of each Market's published navigation) becomes version 1, in its
-- order, in the name of the admin who published it. The site searched the label of an entry, so an
-- entry with its own label becomes a word; one without becomes the category itself. An entry seen
-- before is left out (word: letter case aside). The navigation rows are not changed: the code no
-- longer reads that slot, and the next navigation draft is written without it.
-- `[[:alnum:]]` follows the database's locale: under locale C a label in a non-Latin script does not
-- count as text and its entry becomes the category.
WITH "entries" AS (
  SELECT
    p."market_id",
    p."tenant_id",
    COALESCE(v."published_at", v."updated_at") AS "changed_at",
    COALESCE(v."published_by", v."updated_by") AS "changed_by",
    e."position",
    e."entry" #>> '{config,categoryId}' AS "category_id",
    btrim(regexp_replace(COALESCE(e."entry" #>> '{config,label}', ''), '\s+', ' ', 'g')) AS "label"
  FROM "storefront"."pages" p
  JOIN "storefront"."page_versions" v
    ON v."market_id" = p."market_id" AND v."page_id" = p."id" AND v."state" = 'published'
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(v."placements" -> 'drawer-popular') = 'array'
      THEN v."placements" -> 'drawer-popular' ELSE '[]'::jsonb END
  ) WITH ORDINALITY AS e("entry", "position")
  WHERE p."system_key" = 'navigation'
    AND e."entry" ->> 'module' = 'nav-category'
    AND e."entry" ->> 'enabled' = 'true'
), "searches" AS (
  SELECT
    "entries".*,
    -- The rules of a word (domain/search-settings.ts): 2 to 40 characters, no markup, and a letter
    -- or a digit in it.
    (char_length("label") BETWEEN 2 AND 40 AND "label" !~ '[<>]' AND "label" ~ '[[:alnum:]]') AS "is_word"
  FROM "entries"
), "firsts" AS (
  SELECT DISTINCT ON ("market_id", "search_key")
    "market_id", "tenant_id", "changed_at", "changed_by", "position", "search"
  FROM (
    SELECT
      "searches".*,
      CASE WHEN "is_word" THEN 'word:' || lower("label") ELSE 'category:' || "category_id" END AS "search_key",
      CASE WHEN "is_word"
        THEN jsonb_build_object('kind', 'word', 'text', "label")
        ELSE jsonb_build_object('kind', 'category', 'id', "category_id") END AS "search"
    FROM "searches"
    WHERE "is_word" OR "category_id" IS NOT NULL
  ) "keyed"
  ORDER BY "market_id", "search_key", "position"
), "ranked" AS (
  SELECT "firsts".*, row_number() OVER (PARTITION BY "market_id" ORDER BY "position") AS "rank"
  FROM "firsts"
)
INSERT INTO "storefront"."search_settings_versions"
  ("market_id", "version", "tenant_id", "document", "changed_at", "changed_by")
SELECT
  "market_id",
  1,
  "tenant_id",
  jsonb_build_object('popular', jsonb_agg("search" ORDER BY "position")),
  "changed_at",
  "changed_by"
FROM "ranked"
WHERE "rank" <= 12
GROUP BY "market_id", "tenant_id", "changed_at", "changed_by"
ON CONFLICT ("market_id", "version") DO NOTHING;

-- Grants: inserted and read, never updated or deleted by the application.
GRANT SELECT, INSERT ON TABLE "storefront"."search_settings_versions" TO "mondapac_app";
