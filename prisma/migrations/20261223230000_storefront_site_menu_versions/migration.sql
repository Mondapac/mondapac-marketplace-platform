-- CMS › Menus (Menus upgrade design v7, PR 2.1): the left menu and the Browse menu of the buyer
-- site, each with its own draft, publish and restore. `site_menu_versions` is insert-only: every
-- save, publish and restore appends the menu's next version, and the primary key refuses two
-- admins writing from the same version. No data is copied here: until a menu has a row, the
-- application reads it from the older navigation page, and its first change stores that history.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "storefront"."site_menu_versions" (
    "market_id" VARCHAR(8) NOT NULL,
    "menu" VARCHAR(8) NOT NULL,
    "version" INTEGER NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "kind" VARCHAR(9) NOT NULL,
    "document" JSONB NOT NULL,
    "restored_from" INTEGER,
    "changed_at" TIMESTAMPTZ(6) NOT NULL,
    "changed_by" UUID NOT NULL,

    CONSTRAINT "site_menu_versions_pkey" PRIMARY KEY ("market_id","menu","version")
);

-- Hand-written checks: closed lists and bounds (the use case validates the document itself, at
-- most 32 KiB; JSONB prints with spaces, so the bound here is twice that).
ALTER TABLE "storefront"."site_menu_versions"
  ADD CONSTRAINT "site_menu_versions_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "site_menu_versions_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "site_menu_versions_menu_check" CHECK ("menu" IN ('left', 'browse')),
  ADD CONSTRAINT "site_menu_versions_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "site_menu_versions_kind_check" CHECK ("kind" IN ('draft', 'published')),
  ADD CONSTRAINT "site_menu_versions_document_check" CHECK (
    jsonb_typeof("document") = 'object' AND octet_length("document"::text) <= 65536),
  ADD CONSTRAINT "site_menu_versions_restored_from_check" CHECK (
    "restored_from" IS NULL OR ("restored_from" >= 1 AND "restored_from" < "version"));

-- AddForeignKey: a restore names an earlier version of the same menu (rows are never deleted).
ALTER TABLE "storefront"."site_menu_versions"
  ADD CONSTRAINT "site_menu_versions_market_id_menu_restored_from_fkey"
  FOREIGN KEY ("market_id", "menu", "restored_from")
  REFERENCES "storefront"."site_menu_versions" ("market_id", "menu", "version")
  ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written: the history reads a menu's newest published rows.
CREATE INDEX "site_menu_versions_published_idx"
  ON "storefront"."site_menu_versions" ("market_id", "menu", "version" DESC)
  WHERE "kind" = 'published';

-- Grants: inserted and read, never updated or deleted by the application.
GRANT SELECT, INSERT ON TABLE "storefront"."site_menu_versions" TO "mondapac_app";
