-- Reverses 20261225166300_identity_credit_confirmation: the new counters go first, so the narrower
-- CHECK can be added back; then the table and the column.
SET lock_timeout = '5s';

DELETE FROM "identity"."sign_in_throttles" WHERE "kind" = 'credit-code.account';

ALTER TABLE "identity"."sign_in_throttles"
  DROP CONSTRAINT "sign_in_throttles_kind_check",
  ADD CONSTRAINT "sign_in_throttles_kind_check" CHECK ("kind" IN (
    'sign-in.account-origin', 'sign-in.account', 'sign-in.origin',
    'second-factor.account', 'mail.account', 'mail.origin', 'sign-out-others.account',
    'email-code.account', 'email-code.global'));

DROP TABLE "identity"."credit_confirmation_codes";

ALTER TABLE "identity"."accounts" DROP COLUMN "sign_in_changed_at";
