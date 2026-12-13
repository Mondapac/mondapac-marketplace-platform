SET lock_timeout = '5s';
-- Reverses 20261214000000_identity_password_is_set.
ALTER TABLE "identity"."password_credentials" DROP COLUMN "is_set";
