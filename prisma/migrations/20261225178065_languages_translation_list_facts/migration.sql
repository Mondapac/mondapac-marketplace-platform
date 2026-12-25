-- The translation list and the key sync at 37,000 keys (translation plan PR 0.3).
-- `area` and `claim_word` are facts of a key that only the code can work out (`areaOf`, the shared
-- claim-word check). The key sync writes them, so the Translations list filters in SQL. NULL means
-- not worked out yet: the sync job fills it at the next worker start. `syncing_release` names the
-- release whose batched sync is under way, so an older worker never writes over a newer one.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "languages"."translation_keys"
  ADD COLUMN "area" VARCHAR(200),
  ADD COLUMN "claim_word" BOOLEAN;
ALTER TABLE "languages"."translation_release" ADD COLUMN "syncing_release" BIGINT;

-- Hand-written: the area of today's keys (about 1,800 per Market), as `areaOf` answers it. The
-- claim word has no SQL form; the sync job fills it.
UPDATE "languages"."translation_keys"
   SET "area" = CASE
         WHEN "key" LIKE 'identity.mail.%' OR "key" LIKE 'notifications.%' THEN 'emails'
         ELSE split_part("key", '.', 1)
       END;

ALTER TABLE "languages"."translation_keys"
  ADD CONSTRAINT "translation_keys_area_check" CHECK ("area" ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,199}$');
ALTER TABLE "languages"."translation_release"
  ADD CONSTRAINT "translation_release_syncing_release_check" CHECK ("syncing_release" >= 0);

GRANT UPDATE ("area", "claim_word") ON TABLE "languages"."translation_keys" TO "mondapac_app";
GRANT UPDATE ("syncing_release") ON TABLE "languages"."translation_release" TO "mondapac_app";
