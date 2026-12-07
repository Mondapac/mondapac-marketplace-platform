-- Storefront information pages (help, about, terms, privacy, ...) are translated in the same
-- store as the code's texts: their keys are of kind `page` (`page.<page>.*`, or `legal.<page>.*`
-- for a legal page, whose translations then need a second person). Only the CHECK widens: no
-- row changes.
SET lock_timeout = '5s';

ALTER TABLE "languages"."translation_keys"
  DROP CONSTRAINT "translation_keys_kind_check",
  ADD CONSTRAINT "translation_keys_kind_check" CHECK ("kind" IN ('site', 'email', 'page'));
