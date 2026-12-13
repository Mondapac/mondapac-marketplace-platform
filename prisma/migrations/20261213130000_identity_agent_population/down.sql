-- Reverses 20261213130000_identity_agent_population. Refused while any agent row exists: putting
-- the three-population CHECKs back would fail on such a row, and removing it here would delete
-- accounts, sessions, sign-in records or invitations silently.
SET lock_timeout = '5s';

DO $refuse$
BEGIN
  IF EXISTS (SELECT 1 FROM "identity"."agent_access")
     OR EXISTS (SELECT 1 FROM "identity"."accounts" WHERE "population" = 'agent')
     OR EXISTS (SELECT 1 FROM "identity"."sessions" WHERE "population" = 'agent')
     OR EXISTS (SELECT 1 FROM "identity"."sign_in_records" WHERE "population" = 'agent')
     OR EXISTS (SELECT 1 FROM "identity"."invitations" WHERE "kind" = 'agent') THEN
    RAISE EXCEPTION 'identity holds agent rows; remove them before reversing 20261213130000';
  END IF;
END
$refuse$;

DROP TABLE "identity"."agent_access";

ALTER TABLE "identity"."invitations"
  DROP CONSTRAINT "invitations_role_id_check",
  DROP CONSTRAINT "invitations_seller_id_check",
  DROP CONSTRAINT "invitations_kind_check",
  ALTER COLUMN "role_id" SET NOT NULL,
  ADD CONSTRAINT "invitations_kind_check" CHECK ("kind" IN ('seller-owner', 'staff', 'admin')),
  ADD CONSTRAINT "invitations_seller_id_check" CHECK (("kind" = 'admin') = ("seller_id" IS NULL));

ALTER TABLE "identity"."sign_in_records"
  DROP CONSTRAINT "sign_in_records_population_check",
  ADD CONSTRAINT "sign_in_records_population_check"
    CHECK ("population" IN ('customer', 'seller', 'admin'));

ALTER TABLE "identity"."sessions"
  DROP CONSTRAINT "sessions_population_check",
  ADD CONSTRAINT "sessions_population_check"
    CHECK ("population" IN ('customer', 'seller', 'admin'));

ALTER TABLE "identity"."accounts"
  DROP CONSTRAINT "accounts_population_check",
  ADD CONSTRAINT "accounts_population_check"
    CHECK ("population" IN ('customer', 'seller', 'admin'));
