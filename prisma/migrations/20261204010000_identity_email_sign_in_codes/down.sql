-- Reverses 20261204000000_identity_email_sign_in_codes: the new counters go first, so the
-- narrower CHECK can be added back; then the table.
SET lock_timeout = '5s';

DELETE FROM "identity"."sign_in_throttles"
  WHERE "kind" IN ('email-code.account', 'email-code.global');

ALTER TABLE "identity"."sign_in_throttles"
  DROP CONSTRAINT "sign_in_throttles_kind_check",
  ADD CONSTRAINT "sign_in_throttles_kind_check" CHECK ("kind" IN (
    'sign-in.account-origin', 'sign-in.account', 'sign-in.origin',
    'second-factor.account', 'mail.account', 'mail.origin', 'sign-out-others.account'));

ALTER TABLE "identity"."sign_in_throttles"
  DROP CONSTRAINT "sign_in_throttles_account_key_check",
  ADD CONSTRAINT "sign_in_throttles_account_key_check" CHECK (
    ("account_key" IS NULL) = ("kind" IN ('sign-in.origin', 'mail.origin'))
    AND ("account_key" IS NULL OR octet_length("account_key") = 32));

DROP TABLE "identity"."email_sign_in_codes";
