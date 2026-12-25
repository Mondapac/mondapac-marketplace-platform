-- Panel languages (translation plan PR 1.2, ADR-0068 decisions 3 and 4): the languages of the
-- seller panel and the admin panel are published on their own. `market_languages` stays the state
-- of the site (and its mails and pages); a panel has its own row, so nothing that reads the site's
-- languages, in this release or the one before, can take a panel's state for the site's.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- The history names the surface that changed; every row of today is the site's.
ALTER TABLE "languages"."market_language_history"
  ADD COLUMN "surface" VARCHAR(16) NOT NULL DEFAULT 'site',
  ADD CONSTRAINT "market_language_history_surface_check" CHECK ("surface" IN ('site', 'seller-panel', 'admin-panel'));

-- CreateTable
CREATE TABLE "languages"."panel_languages" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "language" VARCHAR(3) NOT NULL,
    "surface" VARCHAR(16) NOT NULL,
    "state" VARCHAR(16) NOT NULL,
    "version" INTEGER NOT NULL,
    "first_published_at" TIMESTAMPTZ(6),
    "pages_seen_at" TIMESTAMPTZ(6),
    "pages_seen_by_account_id" UUID,
    "added_at" TIMESTAMPTZ(6) NOT NULL,
    "added_by_account_id" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by_account_id" UUID NOT NULL,

    CONSTRAINT "panel_languages_pkey" PRIMARY KEY ("id")
);

-- The version of the texts a panel's reader keeps. Its own table, not a surface in
-- `catalogue_versions`: the previous release reads that one by Market and language alone, and would
-- move a panel's version in place of the site's (both releases run during a deploy, and the older one
-- alone after a rollback).
-- CreateTable
CREATE TABLE "languages"."panel_catalogue_versions" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "language" VARCHAR(3) NOT NULL,
    "surface" VARCHAR(16) NOT NULL,
    "version" INTEGER NOT NULL,
    "bumped_at" TIMESTAMPTZ(6) NOT NULL,
    "pending" BOOLEAN NOT NULL,

    CONSTRAINT "panel_catalogue_versions_pkey" PRIMARY KEY ("market_id","language","surface")
);

-- CreateTable
CREATE TABLE "languages"."translator_scopes" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "account_id" UUID NOT NULL,
    "languages" VARCHAR(3)[] NOT NULL,
    "surfaces" VARCHAR(16)[] NOT NULL,
    "version" INTEGER NOT NULL,
    "added_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by_account_id" UUID NOT NULL,

    CONSTRAINT "translator_scopes_pkey" PRIMARY KEY ("market_id","account_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "panel_languages_market_id_language_surface_key" ON "languages"."panel_languages"("market_id", "language", "surface");

-- AddForeignKey
ALTER TABLE "languages"."panel_languages" ADD CONSTRAINT "panel_languages_market_language_fkey" FOREIGN KEY ("market_id", "language") REFERENCES "languages"."market_languages"("market_id", "language") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written: scope and value checks.
ALTER TABLE "languages"."panel_languages"
  ADD CONSTRAINT "panel_languages_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "panel_languages_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "panel_languages_language_check" CHECK ("language" ~ '^[a-z]{2,3}$'),
  ADD CONSTRAINT "panel_languages_surface_check" CHECK ("surface" IN ('seller-panel', 'admin-panel')),
  ADD CONSTRAINT "panel_languages_state_check" CHECK ("state" IN ('draft', 'published', 'turned-off')),
  ADD CONSTRAINT "panel_languages_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "panel_languages_first_published_check" CHECK ("state" = 'draft' OR "first_published_at" IS NOT NULL),
  -- Who saw the pages and when are written together, and a published language has both.
  ADD CONSTRAINT "panel_languages_pages_seen_check" CHECK (
    ("pages_seen_at" IS NULL) = ("pages_seen_by_account_id" IS NULL)
    AND ("state" <> 'published' OR "pages_seen_at" IS NOT NULL)),
  ADD CONSTRAINT "panel_languages_updated_at_check" CHECK ("updated_at" >= "added_at");

ALTER TABLE "languages"."panel_catalogue_versions"
  ADD CONSTRAINT "panel_catalogue_versions_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "panel_catalogue_versions_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "panel_catalogue_versions_language_check" CHECK ("language" ~ '^[a-z]{2,3}$'),
  ADD CONSTRAINT "panel_catalogue_versions_surface_check" CHECK ("surface" IN ('seller-panel', 'admin-panel')),
  ADD CONSTRAINT "panel_catalogue_versions_version_check" CHECK ("version" >= 1);

ALTER TABLE "languages"."translator_scopes"
  ADD CONSTRAINT "translator_scopes_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "translator_scopes_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  -- An empty list is not "everything": a scope names at least one language and one surface.
  ADD CONSTRAINT "translator_scopes_languages_check" CHECK (
    cardinality("languages") BETWEEN 1 AND 50 AND array_position("languages", NULL) IS NULL
    AND array_to_string("languages", ',') ~ '^[a-z]{2,3}(,[a-z]{2,3})*$'),
  ADD CONSTRAINT "translator_scopes_surfaces_check" CHECK (
    cardinality("surfaces") BETWEEN 1 AND 3 AND array_position("surfaces", NULL) IS NULL
    AND "surfaces" <@ ARRAY['site', 'seller-panel', 'admin-panel']::VARCHAR(16)[]),
  ADD CONSTRAINT "translator_scopes_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "translator_scopes_updated_at_check" CHECK ("updated_at" >= "added_at"),
  -- Nobody widens their own scope.
  ADD CONSTRAINT "translator_scopes_not_own_check" CHECK ("updated_by_account_id" <> "account_id");

-- The same rules as `market_languages_guard`, for a panel: a first publish is kept for good, a
-- published language never goes back to Draft, and only a Draft never published is deleted (when its
-- language is removed from the Market).
CREATE FUNCTION "languages"."panel_languages_guard"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."state" <> 'draft' OR OLD."first_published_at" IS NOT NULL THEN
      RAISE EXCEPTION 'languages.panel_languages: only a Draft never published may be removed'
        USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD."state" <> 'draft' AND NEW."state" = 'draft' THEN
    RAISE EXCEPTION 'languages.panel_languages: a published language never returns to Draft'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."first_published_at" IS NOT NULL
     AND NEW."first_published_at" IS DISTINCT FROM OLD."first_published_at" THEN
    RAISE EXCEPTION 'languages.panel_languages: the first publish is never changed'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;

CREATE TRIGGER "panel_languages_guard" BEFORE UPDATE OR DELETE ON "languages"."panel_languages"
  FOR EACH ROW EXECUTE FUNCTION "languages"."panel_languages_guard"();

-- Grants. No statement moves a row to another language, surface, Market or account.
GRANT SELECT, INSERT, DELETE,
  UPDATE ("state", "version", "first_published_at", "pages_seen_at", "pages_seen_by_account_id", "updated_at", "updated_by_account_id")
  ON TABLE "languages"."panel_languages" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("version", "bumped_at", "pending")
  ON TABLE "languages"."panel_catalogue_versions" TO "mondapac_app";
GRANT SELECT, INSERT, DELETE,
  UPDATE ("languages", "surfaces", "version", "updated_at", "updated_by_account_id")
  ON TABLE "languages"."translator_scopes" TO "mondapac_app";
