-- Reverses 20261225186760_marketing_occasions: the occasions admins added or changed are lost, and the
-- templates of Market config stand again. Campaigns and confirmed dates keep their occasion keys.
SET lock_timeout = '5s';

REVOKE ALL ON TABLE "marketing"."occasions" FROM "mondapac_app";
DROP TABLE "marketing"."occasions";
