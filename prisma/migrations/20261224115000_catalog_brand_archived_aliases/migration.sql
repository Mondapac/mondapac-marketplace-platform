-- Brands upgrade PR 2.3 (design admin/brands-upgrade v3 section 6, owner «ساخت» 23 Dec 2026): the
-- spellings of an archived brand are free for other brands.
--  1. `brand_archived_aliases`: the spellings an archive (not a merge) set aside, for a Restore.
--  2. Backfill: the aliases of the brands already archived without a merge move there, so their
--     spellings are free from today, as for a brand archived tomorrow. A merged brand has none (its
--     merge gave them to the target).
-- The products that still point at an archived brand are released by the catalog job
-- `catalog.release-archived-brand-products`, in small batches per Market, not by this migration.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "catalog"."brand_archived_aliases" (
    "id" UUID NOT NULL,
    "brand_id" UUID NOT NULL,
    "alias" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "archived_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "brand_archived_aliases_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
ALTER TABLE "catalog"."brand_archived_aliases" ADD CONSTRAINT "brand_archived_aliases_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "catalog"."brands"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written. The same rule as brand_aliases; one row per brand and spelling, any case (two
-- archived brands may have the same one). It also serves the reads by brand.
ALTER TABLE "catalog"."brand_archived_aliases"
  ADD CONSTRAINT "brand_archived_aliases_alias_check" CHECK ("alias" = btrim("alias") AND length("alias") BETWEEN 1 AND 120);
CREATE UNIQUE INDEX "brand_archived_aliases_brand_id_alias_lower_key"
  ON "catalog"."brand_archived_aliases" ("brand_id", lower("alias"));

-- Backfill. One statement, so no spelling is ever in both tables or in neither.
WITH moved AS (
  DELETE FROM "catalog"."brand_aliases" a
  USING "catalog"."brands" b
  WHERE b."id" = a."brand_id" AND b."status" = 'archived' AND b."merged_into_id" IS NULL
  RETURNING a."id", a."brand_id", a."alias", a."created_at", b."updated_at"
)
INSERT INTO "catalog"."brand_archived_aliases" ("id", "brand_id", "alias", "created_at", "archived_at")
SELECT "id", "brand_id", "alias", "created_at", "updated_at" FROM moved;

-- A Restore moves the rows back and deletes them; a row is never changed.
GRANT SELECT, INSERT, DELETE ON TABLE "catalog"."brand_archived_aliases" TO "mondapac_app";
