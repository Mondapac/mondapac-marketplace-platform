-- Reverts 20261225178065_languages_translation_list_facts. Only facts the code can work out again
-- are dropped; no key and no translation is touched.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "languages"."translation_release" DROP COLUMN "syncing_release";
ALTER TABLE "languages"."translation_keys" DROP COLUMN "claim_word", DROP COLUMN "area";
