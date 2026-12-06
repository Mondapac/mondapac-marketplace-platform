-- Reverses 20261206040000_languages_preview_sessions: every staff preview ends (a browser still
-- holding a preview cookie sees the site as before).
SET lock_timeout = '5s';

REVOKE ALL ON TABLE "languages"."preview_sessions" FROM "mondapac_app";

DROP TABLE "languages"."preview_sessions";
