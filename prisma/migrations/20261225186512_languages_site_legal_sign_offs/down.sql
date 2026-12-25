-- Reverses 20261225186512_languages_site_legal_sign_offs. The Market's lawyer sign-offs are gone:
-- export the table first when it holds any (their approval files stay in object storage until swept by
-- hand). The legal texts stay obsolete: the release before reads "English missing" for a legal page
-- until that page is published again.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "languages"."translation_keys"
  DROP CONSTRAINT "translation_keys_legal_obsolete_check";

REVOKE ALL ON TABLE "languages"."site_legal_sign_offs" FROM "mondapac_app";

DROP TABLE "languages"."site_legal_sign_offs";
