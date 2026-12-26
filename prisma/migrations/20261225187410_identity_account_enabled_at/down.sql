-- Reverses 20261225187410_identity_account_enabled_at. The instants are lost; the release before does
-- not read them.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "identity"."accounts" DROP COLUMN "enabled_at";
