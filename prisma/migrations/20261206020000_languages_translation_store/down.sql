-- Reverses 20261206020000_languages_translation_store: the grants first, then the tables. Every
-- translation, its revisions and the synced key catalogue are lost with it (the buyer site falls
-- back to English); the next sync rebuilds the keys, the translations do not come back.
SET lock_timeout = '5s';

REVOKE ALL ON TABLE "languages"."catalogue_versions" FROM "mondapac_app";
REVOKE ALL ON TABLE "languages"."translation_revisions" FROM "mondapac_app";
REVOKE ALL ON TABLE "languages"."translations" FROM "mondapac_app";
REVOKE ALL ON TABLE "languages"."translation_release" FROM "mondapac_app";
REVOKE ALL ON TABLE "languages"."translation_keys" FROM "mondapac_app";

DROP TABLE "languages"."catalogue_versions";
DROP TABLE "languages"."translation_revisions";
DROP TABLE "languages"."translations";
DROP TABLE "languages"."translation_release";
DROP TABLE "languages"."translation_keys";
