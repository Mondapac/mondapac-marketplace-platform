-- Reverses 20261224060000_blog_post_previews: every post preview link is gone (an open preview tab
-- shows "This preview has ended" on its next read, and its pictures stop loading).
SET lock_timeout = '5s';

REVOKE ALL ON TABLE "blog"."post_previews" FROM "mondapac_app";

DROP TABLE "blog"."post_previews";
