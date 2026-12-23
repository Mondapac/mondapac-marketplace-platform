-- CMS › Mega menus (mega menu design v4, phase 1, PR 1.1): the mega menus of the buyer site. A
-- Market has at most 30 menus that are not archived; each is one document with draft, publish and
-- restore. `mega_menu_versions` is insert-only: every save, publish and restore appends the next
-- version, and the primary key refuses two admins writing from the same version. `mega_menus`
-- holds the name, the newest version (the working copy) and the published version (what buyers
-- see). Which menu a page shows comes with PR 1.2.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "storefront"."mega_menus" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slot" SMALLINT NOT NULL,
    "version" INTEGER NOT NULL,
    "published_version" INTEGER,
    "archived_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID NOT NULL,

    CONSTRAINT "mega_menus_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "storefront"."mega_menu_versions" (
    "market_id" VARCHAR(8) NOT NULL,
    "menu_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "kind" VARCHAR(9) NOT NULL,
    "document" JSONB NOT NULL,
    "restored_from" INTEGER,
    "changed_at" TIMESTAMPTZ(6) NOT NULL,
    "changed_by" UUID NOT NULL,

    CONSTRAINT "mega_menu_versions_pkey" PRIMARY KEY ("market_id","menu_id","version")
);

-- CreateIndex: the target of the versions' foreign key (and of PR 1.2's settings and assignments),
-- so a row can never name a menu of another Market.
CREATE UNIQUE INDEX "mega_menus_market_id_id_key" ON "storefront"."mega_menus"("market_id", "id");

-- Hand-written: a menu that is not archived holds one of 30 places, so the Market's limit holds
-- also when two admins add a menu at the same moment. Archiving frees the place.
CREATE UNIQUE INDEX "mega_menus_active_slot_key"
  ON "storefront"."mega_menus" ("market_id", "slot")
  WHERE "archived_at" IS NULL;

-- Hand-written: the version history of a menu reads its newest published rows.
CREATE INDEX "mega_menu_versions_published_idx"
  ON "storefront"."mega_menu_versions" ("market_id", "menu_id", "version" DESC)
  WHERE "kind" = 'published';

-- Hand-written checks: closed lists and bounds (the use case validates the document itself, at
-- most 64 KiB; JSONB prints with spaces, so the bound here is twice that).
ALTER TABLE "storefront"."mega_menus"
  ADD CONSTRAINT "mega_menus_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "mega_menus_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "mega_menus_name_check" CHECK (
    char_length("name") BETWEEN 1 AND 80 AND "name" !~ '[[:cntrl:]]'),
  ADD CONSTRAINT "mega_menus_slot_check" CHECK ("slot" BETWEEN 1 AND 30),
  ADD CONSTRAINT "mega_menus_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "mega_menus_published_version_check" CHECK (
    "published_version" IS NULL OR "published_version" BETWEEN 1 AND "version");

ALTER TABLE "storefront"."mega_menu_versions"
  ADD CONSTRAINT "mega_menu_versions_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "mega_menu_versions_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "mega_menu_versions_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "mega_menu_versions_kind_check" CHECK ("kind" IN ('draft', 'published')),
  ADD CONSTRAINT "mega_menu_versions_document_check" CHECK (
    jsonb_typeof("document") = 'object' AND octet_length("document"::text) <= 131072),
  ADD CONSTRAINT "mega_menu_versions_restored_from_check" CHECK (
    "restored_from" IS NULL OR ("restored_from" >= 1 AND "restored_from" < "version"));

-- AddForeignKey: a version belongs to a menu of its Market (menus are archived, never deleted).
ALTER TABLE "storefront"."mega_menu_versions"
  ADD CONSTRAINT "mega_menu_versions_market_id_menu_id_fkey"
  FOREIGN KEY ("market_id", "menu_id")
  REFERENCES "storefront"."mega_menus" ("market_id", "id")
  ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey: a restore names an earlier version of the same menu.
ALTER TABLE "storefront"."mega_menu_versions"
  ADD CONSTRAINT "mega_menu_versions_market_id_menu_id_restored_from_fkey"
  FOREIGN KEY ("market_id", "menu_id", "restored_from")
  REFERENCES "storefront"."mega_menu_versions" ("market_id", "menu_id", "version")
  ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey: what buyers see is a stored version of this menu.
ALTER TABLE "storefront"."mega_menus"
  ADD CONSTRAINT "mega_menus_market_id_id_published_version_fkey"
  FOREIGN KEY ("market_id", "id", "published_version")
  REFERENCES "storefront"."mega_menu_versions" ("market_id", "menu_id", "version")
  ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Grants: a menu is created, renamed, moved to its next version and archived, never deleted and
-- never moved to another Market; a version is inserted and read, never changed.
GRANT SELECT, INSERT ON TABLE "storefront"."mega_menus" TO "mondapac_app";
GRANT UPDATE ("name", "version", "published_version", "archived_at", "updated_at", "updated_by")
  ON TABLE "storefront"."mega_menus" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "storefront"."mega_menu_versions" TO "mondapac_app";
