-- Reverses 20261225178120_languages_panel_translation_keys. Fails while an `admin` or `seller` key
-- exists (no key is ever deleted), so a rollback cannot silently drop translations. A rollback of the
-- release alone needs no down: see "Rollback" in docs/modules/languages/notes.md for what the older code does with them.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "languages"."translation_keys"
  DROP CONSTRAINT "translation_keys_panel_prefix_check",
  DROP CONSTRAINT "translation_keys_kind_check",
  ADD CONSTRAINT "translation_keys_kind_check" CHECK ("kind" IN ('site', 'email', 'page'));
