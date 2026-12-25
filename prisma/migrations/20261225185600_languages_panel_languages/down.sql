-- Reverses 20261225185600_languages_panel_languages. Refused while the history holds a change of a
-- panel (it is insert-only, and the older code would show it as the site's). The panels' languages,
-- their catalogue versions (worked out again from the next save) and the translators' scopes are
-- lost: take the translation keys from outside translators before a rollback, because the older code
-- knows no scope.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

DO $$
BEGIN
  IF EXISTS (SELECT FROM "languages"."market_language_history" WHERE "surface" <> 'site') THEN
    RAISE EXCEPTION 'languages.market_language_history holds changes of a panel language';
  END IF;
END; $$;

REVOKE ALL ON TABLE "languages"."translator_scopes" FROM "mondapac_app";
REVOKE ALL ON TABLE "languages"."panel_catalogue_versions" FROM "mondapac_app";
REVOKE ALL ON TABLE "languages"."panel_languages" FROM "mondapac_app";
DROP TABLE "languages"."translator_scopes";
DROP TABLE "languages"."panel_catalogue_versions";
DROP TABLE "languages"."panel_languages";
DROP FUNCTION "languages"."panel_languages_guard"();

ALTER TABLE "languages"."market_language_history"
  DROP CONSTRAINT "market_language_history_surface_check",
  DROP COLUMN "surface";
