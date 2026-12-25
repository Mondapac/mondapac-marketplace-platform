-- Marketing notifications on a customer's phone or computer (marketing plan PR 5.5): a second
-- channel beside `email`, and the version of its words. The CHECKs only get wider, so every stored
-- row passes; an API node of the version before never writes the new values.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "legal"."marketing_consents"
  DROP CONSTRAINT "marketing_consents_channel_check",
  DROP CONSTRAINT "marketing_consents_wording_check",
  ADD CONSTRAINT "marketing_consents_channel_check" CHECK ("channel" IN ('email', 'push')),
  ADD CONSTRAINT "marketing_consents_wording_check" CHECK ("wording" IN ('sign-up-1', 'settings-1', 'kinds-1', 'phone-1')),
  -- The words of one channel never prove a consent on the other, and agreeing to `push` needs them.
  ADD CONSTRAINT "marketing_consents_push_wording_check" CHECK (
    CASE WHEN "channel" = 'push'
      THEN "wording" IS NOT DISTINCT FROM 'phone-1' OR ("wording" IS NULL AND NOT "granted")
      ELSE "wording" IS DISTINCT FROM 'phone-1' END);
ALTER TABLE "legal"."marketing_consent_changes"
  DROP CONSTRAINT "marketing_consent_changes_channel_check",
  DROP CONSTRAINT "marketing_consent_changes_wording_check",
  ADD CONSTRAINT "marketing_consent_changes_channel_check" CHECK ("channel" IN ('email', 'push')),
  ADD CONSTRAINT "marketing_consent_changes_wording_check" CHECK ("wording" IN ('sign-up-1', 'settings-1', 'kinds-1', 'phone-1')),
  ADD CONSTRAINT "marketing_consent_changes_push_wording_check" CHECK (
    CASE WHEN "channel" = 'push'
      THEN "wording" IS NOT DISTINCT FROM 'phone-1' OR ("wording" IS NULL AND NOT "granted")
      ELSE "wording" IS DISTINCT FROM 'phone-1' END);
