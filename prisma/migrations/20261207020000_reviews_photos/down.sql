-- Reverses 20261207020000_reviews_photos. The rows go with the table; their files stay in the
-- object store under `review-photos/` until removed by hand (no row names them any more).
SET lock_timeout = '5s';

REVOKE UPDATE ("status", "deleting_at") ON TABLE "reviews"."review_photos" FROM "mondapac_app";
REVOKE SELECT, INSERT, DELETE ON TABLE "reviews"."review_photos" FROM "mondapac_app";
DROP TABLE "reviews"."review_photos";
