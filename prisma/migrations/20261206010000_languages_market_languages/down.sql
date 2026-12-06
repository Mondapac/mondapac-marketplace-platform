-- Reverses 20261206010000_languages_market_languages: the grants first, then the tables and the
-- trigger functions. Every Market language, its history and the unpublished events are lost with
-- it (every Market falls back to its default language). The empty schema "languages" stays,
-- without its USAGE grant, as the leftover check of docs/design/data/platform.md 10.5 expects.
SET lock_timeout = '5s';

REVOKE ALL ON TABLE "languages"."outbox" FROM "mondapac_app";
REVOKE ALL ON TABLE "languages"."market_language_history" FROM "mondapac_app";
REVOKE ALL ON TABLE "languages"."market_languages" FROM "mondapac_app";
REVOKE USAGE ON SCHEMA "languages" FROM "mondapac_app";

DROP TABLE "languages"."outbox";
DROP TABLE "languages"."market_language_history";
DROP TABLE "languages"."market_languages";
DROP FUNCTION "languages"."market_languages_guard"();
DROP FUNCTION "languages"."reject_mutation"();
