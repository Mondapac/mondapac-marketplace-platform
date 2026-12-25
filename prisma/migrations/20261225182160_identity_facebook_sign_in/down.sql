-- Reverses 20261225182160_identity_facebook_sign_in. Facebook connections go first, or the old
-- check would refuse them: those buyers keep their accounts and log in with an emailed code.
SET lock_timeout = '5s';

-- No new Facebook row between the delete and the check.
LOCK TABLE "identity"."external_identities" IN ACCESS EXCLUSIVE MODE;

DELETE FROM "identity"."external_identities" WHERE "provider" = 'facebook';

ALTER TABLE "identity"."external_identities"
  DROP CONSTRAINT "external_identities_provider_check",
  ADD CONSTRAINT "external_identities_provider_check" CHECK ("provider" IN ('google'));
