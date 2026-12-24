-- Brands upgrade PR 2.2 (design admin/brands-upgrade v3 section 6, owner «ساخت» 23 Dec 2026): the
-- sliders, showcases and brand page menus that name a merged brand follow it, and return on Undo.
--  1. `brand_reference_merges`: the merge runs catalog's events told storefront about. Ids only.
--  2. `brand_reference_places`: each place storefront changed, with the brand the admin chose and
--     the one written instead, so an Undo returns exactly those and no place an admin changed since.
-- New tables only: nothing to backfill (merges made before today published no event).
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "storefront"."brand_reference_merges" (
    "market_id" VARCHAR(8) NOT NULL,
    "run_id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "source_brand_id" UUID NOT NULL,
    "target_brand_id" UUID NOT NULL,
    "merged_at" TIMESTAMPTZ(6) NOT NULL,
    "undone_at" TIMESTAMPTZ(6),

    CONSTRAINT "brand_reference_merges_pkey" PRIMARY KEY ("market_id","run_id")
);

-- CreateTable
CREATE TABLE "storefront"."brand_reference_places" (
    "market_id" VARCHAR(8) NOT NULL,
    "owner" TEXT NOT NULL,
    "owner_id" UUID NOT NULL,
    "version" TEXT NOT NULL,
    "slot" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "working" BOOLEAN NOT NULL,
    "base" UUID[],
    "written" UUID[],

    CONSTRAINT "brand_reference_places_pkey" PRIMARY KEY ("market_id","owner","owner_id","version","slot")
);

-- Hand-written checks: the same key formats as the other storefront tables, and closed values. A
-- hand-picked showcase holds at most 24 brands.
ALTER TABLE "storefront"."brand_reference_merges"
  ADD CONSTRAINT "brand_reference_merges_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "brand_reference_merges_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "brand_reference_merges_brands_check" CHECK ("source_brand_id" <> "target_brand_id");

ALTER TABLE "storefront"."brand_reference_places"
  ADD CONSTRAINT "brand_reference_places_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "brand_reference_places_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "brand_reference_places_owner_check" CHECK ("owner" IN ('slider', 'showcase', 'mega-menu')),
  ADD CONSTRAINT "brand_reference_places_version_check" CHECK (char_length("version") BETWEEN 1 AND 40),
  ADD CONSTRAINT "brand_reference_places_slot_check" CHECK (char_length("slot") BETWEEN 1 AND 64),
  ADD CONSTRAINT "brand_reference_places_base_check" CHECK (cardinality("base") BETWEEN 1 AND 24),
  ADD CONSTRAINT "brand_reference_places_written_check" CHECK (cardinality("written") BETWEEN 1 AND 24);

-- Grants: a merge is noted once and stamped when undone; places are replaced per document.
GRANT SELECT, INSERT, UPDATE ("undone_at") ON TABLE "storefront"."brand_reference_merges" TO "mondapac_app";
GRANT SELECT, INSERT, DELETE ON TABLE "storefront"."brand_reference_places" TO "mondapac_app";
