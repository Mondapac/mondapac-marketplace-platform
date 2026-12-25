-- Reverses 20261225183010_legal_push_consent. The version before knows no `push` channel, so those
-- consents and their history are deleted: export them first if any notification was ever sent.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

DELETE FROM "legal"."marketing_consents" WHERE "channel" = 'push';
DELETE FROM "legal"."marketing_consent_changes" WHERE "channel" = 'push';

ALTER TABLE "legal"."marketing_consents"
  DROP CONSTRAINT "marketing_consents_push_wording_check",
  DROP CONSTRAINT "marketing_consents_channel_check",
  DROP CONSTRAINT "marketing_consents_wording_check",
  ADD CONSTRAINT "marketing_consents_channel_check" CHECK ("channel" IN ('email')),
  ADD CONSTRAINT "marketing_consents_wording_check" CHECK ("wording" IN ('sign-up-1', 'settings-1', 'kinds-1'));
ALTER TABLE "legal"."marketing_consent_changes"
  DROP CONSTRAINT "marketing_consent_changes_push_wording_check",
  DROP CONSTRAINT "marketing_consent_changes_channel_check",
  DROP CONSTRAINT "marketing_consent_changes_wording_check",
  ADD CONSTRAINT "marketing_consent_changes_channel_check" CHECK ("channel" IN ('email')),
  ADD CONSTRAINT "marketing_consent_changes_wording_check" CHECK ("wording" IN ('sign-up-1', 'settings-1', 'kinds-1'));
