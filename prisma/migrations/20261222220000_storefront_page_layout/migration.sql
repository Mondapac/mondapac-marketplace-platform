-- Page editor PR 2.1 (design v5, model B; john 22 Dec 2026): a page version may arrange its
-- modules in sections and columns. `layout` is the arrangement (per slot, a list of sections whose
-- columns name placement ids); `placements` stays the modules themselves and is always written
-- with it, derived from it by the application. No layout (NULL) is the page as before: every
-- module its own one-column section. No data is migrated.
-- `layout_revision` is raised by every add, removal and move, so a stale arrangement is refused
-- instead of written over another admin's change.
SET lock_timeout = '5s';

ALTER TABLE "storefront"."page_versions"
  ADD COLUMN "layout" JSONB,
  ADD COLUMN "layout_revision" INTEGER NOT NULL DEFAULT 1;

ALTER TABLE "storefront"."page_versions"
  ADD CONSTRAINT "page_versions_layout_check"
    CHECK ("layout" IS NULL OR jsonb_typeof("layout") = 'object'),
  ADD CONSTRAINT "page_versions_layout_revision_check" CHECK ("layout_revision" >= 1);

GRANT UPDATE ("layout", "layout_revision") ON TABLE "storefront"."page_versions" TO "mondapac_app";
