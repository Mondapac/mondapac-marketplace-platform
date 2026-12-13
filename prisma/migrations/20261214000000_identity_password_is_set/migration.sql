SET lock_timeout = '5s';
-- Whether a customer chose a password (storefront fix: a buyer who signed up with an emailed code
-- or Google could not set one, because Settings asked for a current password nobody knows).
--
-- `is_set` is false while `password_hash` is the hash of a random secret nobody holds; a change or
-- a reset writes true. Every existing row starts true (the default), then the rows that can be
-- told apart are marked false:
-- - an account made on the "Welcome" step of an emailed code (or claimed there): its credential
--   was written in the same unit, with the same instant, as the code row's `completed_at`;
-- - an account made through a sign-in provider: its credential, the account and its external
--   identity share one instant.
-- A later password change moved `changed_at`, so such an account keeps true. A row that cannot be
-- told apart (a code row reused since) keeps true: Settings still offers the emailed link there.
-- No new grant: the application role already has SELECT, INSERT and UPDATE on the table.

ALTER TABLE "identity"."password_credentials"
  ADD COLUMN "is_set" BOOLEAN NOT NULL DEFAULT true;

UPDATE "identity"."password_credentials" AS pc
SET "is_set" = false
FROM "identity"."accounts" AS a
WHERE a."market_id" = pc."market_id"
  AND a."id" = pc."account_id"
  AND a."population" = 'customer'
  AND (
    EXISTS (
      SELECT 1 FROM "identity"."email_sign_in_codes" AS c
      WHERE c."market_id" = a."market_id"
        AND c."email_normalized" = a."email_normalized"
        AND c."completed_at" = pc."changed_at")
    OR EXISTS (
      SELECT 1 FROM "identity"."external_identities" AS e
      WHERE e."market_id" = a."market_id"
        AND e."account_id" = a."id"
        AND e."created_at" = a."created_at"
        AND pc."changed_at" = a."created_at")
  );
