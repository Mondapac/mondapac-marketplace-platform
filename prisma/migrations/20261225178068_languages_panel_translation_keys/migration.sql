-- The texts of the admin and the seller panel join the translation store (translation plan PR 0.2,
-- ADR-0068 decision 3): kinds `admin` and `seller`. Only the CHECK widens; the key sync of the
-- release writes the rows. No grant changes.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "languages"."translation_keys"
  DROP CONSTRAINT "translation_keys_kind_check",
  ADD CONSTRAINT "translation_keys_kind_check" CHECK ("kind" IN ('site', 'email', 'page', 'admin', 'seller'));

-- Hand-written: the prefix of a key and its kind say the same. Every read that serves the public
-- leaves panel texts out by kind, so a panel text can never be stored under a public kind.
ALTER TABLE "languages"."translation_keys"
  ADD CONSTRAINT "translation_keys_panel_prefix_check" CHECK (
    ("kind" = 'admin') = starts_with("key", 'admin-panel.')
    AND ("kind" = 'seller') = starts_with("key", 'seller-panel.'));
