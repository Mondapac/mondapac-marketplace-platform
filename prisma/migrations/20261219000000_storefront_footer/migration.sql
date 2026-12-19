-- CMS › Footer (footer management design v3, phase 1): the footer of the buyer site as one
-- document per Market, with draft, publish and restore. `footer_versions` is insert-only: every
-- save, publish and restore appends the next version; the primary key refuses two admins writing
-- from the same version. The newest row is the working copy, the newest `published` row is what
-- buyers see (none: the built-in footer of the code).
SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "storefront"."footer_versions" (
    "market_id" VARCHAR(8) NOT NULL,
    "version" INTEGER NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "kind" VARCHAR(9) NOT NULL,
    "document" JSONB NOT NULL,
    "restored_from" INTEGER,
    "changed_at" TIMESTAMPTZ(6) NOT NULL,
    "changed_by" UUID NOT NULL,

    CONSTRAINT "footer_versions_pkey" PRIMARY KEY ("market_id","version")
);

-- Hand-written checks: closed lists and bounds (the use case validates the document itself).
-- 64 KiB is far above the largest valid document (about 8 KiB) and stops a runaway write.
ALTER TABLE "storefront"."footer_versions"
  ADD CONSTRAINT "footer_versions_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "footer_versions_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "footer_versions_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "footer_versions_kind_check" CHECK ("kind" IN ('draft', 'published')),
  ADD CONSTRAINT "footer_versions_document_check" CHECK (
    jsonb_typeof("document") = 'object' AND octet_length("document"::text) <= 65536),
  ADD CONSTRAINT "footer_versions_restored_from_check" CHECK (
    "restored_from" IS NULL OR ("restored_from" >= 1 AND "restored_from" < "version"));

-- A restore names a version of the same Market (rows are never deleted, so Restrict never fires).
ALTER TABLE "storefront"."footer_versions"
  ADD CONSTRAINT "footer_versions_market_id_restored_from_fkey"
  FOREIGN KEY ("market_id", "restored_from")
  REFERENCES "storefront"."footer_versions" ("market_id", "version")
  ON DELETE RESTRICT ON UPDATE RESTRICT;

-- What buyers see and the version history read the newest published rows of a Market.
CREATE INDEX "footer_versions_published_idx"
  ON "storefront"."footer_versions" ("market_id", "version" DESC)
  WHERE "kind" = 'published';

-- Grants: inserted and read, never updated or deleted by the application.
GRANT SELECT, INSERT ON TABLE "storefront"."footer_versions" TO "mondapac_app";
