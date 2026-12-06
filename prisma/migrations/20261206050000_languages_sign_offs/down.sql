-- Reverses 20261206050000_languages_sign_offs: the publish gate's sign-offs are gone (their
-- approval files stay in object storage until swept by hand).
SET lock_timeout = '5s';

REVOKE ALL ON TABLE "languages"."native_reviews" FROM "mondapac_app";
REVOKE ALL ON TABLE "languages"."legal_sign_offs" FROM "mondapac_app";

DROP TABLE "languages"."native_reviews";
DROP TABLE "languages"."legal_sign_offs";
