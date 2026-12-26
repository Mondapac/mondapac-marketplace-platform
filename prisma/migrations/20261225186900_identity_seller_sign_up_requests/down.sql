-- Reverses 20261225186900_identity_seller_sign_up_requests. The rows live about an hour: whoever is
-- in the middle of a sign-up starts again.
SET lock_timeout = '5s';

DROP TABLE "identity"."seller_sign_up_requests";
