-- Reverses 20261207130000_languages_page_translation_keys. Fails while a `page` key exists (no
-- key is ever deleted), so a rollback cannot silently drop translations.
SET lock_timeout = '5s';

ALTER TABLE "languages"."translation_keys"
  DROP CONSTRAINT "translation_keys_kind_check",
  ADD CONSTRAINT "translation_keys_kind_check" CHECK ("kind" IN ('site', 'email'));
