-- Mega menu settings (mega menu design v4, phase 1, PR 1.2): the on/off switch, the default menu
-- and the menu a page or group of pages is given. `mega_menu_settings` is one row per Market,
-- written on the first change (no row: off, no default, version 1). It is the lock and the version
-- of everything here: a change of a page's menu moves it too. `mega_menu_assignments` holds one
-- row per target, so two menus never compete for a page; a target without a row follows the
-- default menu.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "storefront"."mega_menu_settings" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "default_menu_id" UUID,
    "version" INTEGER NOT NULL,
    "updated_at" TIMESTAMPTZ(6),
    "updated_by" UUID,

    CONSTRAINT "mega_menu_settings_pkey" PRIMARY KEY ("market_id")
);

-- CreateTable
CREATE TABLE "storefront"."mega_menu_assignments" (
    "market_id" VARCHAR(8) NOT NULL,
    "target_kind" VARCHAR(16) NOT NULL,
    "target_key" VARCHAR(36) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "menu_id" UUID,
    "include_subcategories" BOOLEAN NOT NULL,
    "include_products" BOOLEAN NOT NULL,
    "changed_at" TIMESTAMPTZ(6) NOT NULL,
    "changed_by" UUID NOT NULL,

    CONSTRAINT "mega_menu_assignments_pkey" PRIMARY KEY ("market_id","target_kind","target_key")
);

-- CreateIndex: the pages of one menu (the "Shown on" tab, the archive) and its foreign key.
CREATE INDEX "mega_menu_assignments_market_id_menu_id_idx"
  ON "storefront"."mega_menu_assignments"("market_id", "menu_id");

-- Hand-written checks: closed lists and bounds; which page keys exist is checked by the use case.
ALTER TABLE "storefront"."mega_menu_settings"
  ADD CONSTRAINT "mega_menu_settings_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "mega_menu_settings_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "mega_menu_settings_version_check" CHECK ("version" >= 1),
  -- Switched on only with a default menu, so no page is left without an answer.
  ADD CONSTRAINT "mega_menu_settings_enabled_check" CHECK (
    NOT "enabled" OR "default_menu_id" IS NOT NULL),
  ADD CONSTRAINT "mega_menu_settings_updated_check" CHECK (
    ("updated_at" IS NULL) = ("updated_by" IS NULL));

ALTER TABLE "storefront"."mega_menu_assignments"
  ADD CONSTRAINT "mega_menu_assignments_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "mega_menu_assignments_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "mega_menu_assignments_target_kind_check" CHECK ("target_kind" IN (
    'site-page', 'info-page', 'landing-page', 'category', 'seller', 'brand', 'group')),
  ADD CONSTRAINT "mega_menu_assignments_target_key_check" CHECK (
    CASE WHEN "target_kind" IN ('landing-page', 'category', 'seller', 'brand')
      THEN "target_key" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      ELSE "target_key" ~ '^[a-z][a-z0-9-]{0,31}$' END),
  ADD CONSTRAINT "mega_menu_assignments_include_check" CHECK (
    "target_kind" = 'category' OR NOT ("include_subcategories" OR "include_products"));

-- AddForeignKey: the default menu and a page's menu are menus of the same Market. That a menu is
-- published and not archived is the use case's rule, under the lock of the settings row.
ALTER TABLE "storefront"."mega_menu_settings"
  ADD CONSTRAINT "mega_menu_settings_market_id_default_menu_id_fkey"
  FOREIGN KEY ("market_id", "default_menu_id")
  REFERENCES "storefront"."mega_menus" ("market_id", "id")
  ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "storefront"."mega_menu_assignments"
  ADD CONSTRAINT "mega_menu_assignments_market_id_menu_id_fkey"
  FOREIGN KEY ("market_id", "menu_id")
  REFERENCES "storefront"."mega_menus" ("market_id", "id")
  ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Grants: the settings row is added once and changed; an assignment is removed or replaced whole
-- (the audit keeps what it was).
GRANT SELECT, INSERT ON TABLE "storefront"."mega_menu_settings" TO "mondapac_app";
GRANT UPDATE ("enabled", "default_menu_id", "version", "updated_at", "updated_by")
  ON TABLE "storefront"."mega_menu_settings" TO "mondapac_app";
GRANT SELECT, INSERT, DELETE ON TABLE "storefront"."mega_menu_assignments" TO "mondapac_app";
