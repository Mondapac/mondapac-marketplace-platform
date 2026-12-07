-- Reverses 20261207040000_reviews_reply_templates. The saved texts go with the table.
SET lock_timeout = '5s';

REVOKE UPDATE ("name", "body", "updated_at") ON TABLE "reviews"."reply_templates" FROM "mondapac_app";
REVOKE SELECT, INSERT, DELETE ON TABLE "reviews"."reply_templates" FROM "mondapac_app";
DROP TABLE "reviews"."reply_templates";
