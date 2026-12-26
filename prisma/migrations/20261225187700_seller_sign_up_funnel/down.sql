-- Reverses 20261225187700_seller_sign_up_funnel. Roll the code back first: every seller sign-up writes
-- identity's table. What was measured is lost and cannot be read again; no sign-up or seller changes.
SET lock_timeout = '5s';

DROP TABLE "reporting"."seller_sign_ups";
DROP TABLE "identity"."seller_sign_up_journeys";
