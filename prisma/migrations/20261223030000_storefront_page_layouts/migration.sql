-- Saved page layouts (page editor design v5 section 7, build PR 3.1): a page's structure (its
-- template key, modules and sections) kept so anyone who may create pages can start a page from it.
-- Rows are inserted and deleted, never changed. Nothing of the source page's address, SEO, link or
-- live window is kept.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "storefront"."page_layouts" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "template_key" TEXT NOT NULL,
    "placements" JSONB NOT NULL,
    "layout" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID NOT NULL,

    CONSTRAINT "page_layouts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex: the "New page" list, newest first.
CREATE INDEX "page_layouts_market_id_created_at_id_idx" ON "storefront"."page_layouts"("market_id", "created_at" DESC, "id" DESC);

-- Hand-written: scope and value checks.
ALTER TABLE "storefront"."page_layouts"
  ADD CONSTRAINT "page_layouts_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "page_layouts_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "page_layouts_name_check" CHECK (char_length("name") BETWEEN 1 AND 80 AND "name" !~ '[[:cntrl:]]'),
  ADD CONSTRAINT "page_layouts_placements_check" CHECK (jsonb_typeof("placements") = 'object' AND octet_length("placements"::text) <= 65536),
  ADD CONSTRAINT "page_layouts_layout_check" CHECK ("layout" IS NULL OR (jsonb_typeof("layout") = 'object' AND octet_length("layout"::text) <= 65536)),
  ADD CONSTRAINT "page_layouts_template_key_check" CHECK ("template_key" ~ '^[a-z][a-z0-9-]{0,63}$');

-- Grants. A layout is saved and may be deleted; it is never changed.
GRANT SELECT, INSERT, DELETE ON TABLE "storefront"."page_layouts" TO "mondapac_app";
