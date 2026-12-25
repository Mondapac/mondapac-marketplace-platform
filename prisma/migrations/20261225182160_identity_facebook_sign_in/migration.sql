-- Social sign-in with Facebook: `external_identities` may name `facebook` as a provider.
-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Wider than the old check, so every row passes; the table holds buyers who joined through a
-- provider only, and the check reads one short column.
ALTER TABLE "identity"."external_identities"
  DROP CONSTRAINT "external_identities_provider_check",
  ADD CONSTRAINT "external_identities_provider_check" CHECK ("provider" IN ('google', 'facebook'));
