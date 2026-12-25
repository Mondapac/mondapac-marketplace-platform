-- Reverses 20261225162000_legal_consent_email_kinds. The kinds customers chose and the version of the
-- words are lost: whoever had stopped only some kinds counts as agreed to every kind their screen
-- named. Before a rollback with real sends, stop the marketing mails (`cartReminders`,
-- `reviewRequests`: `off`).
SET lock_timeout = '5s';
SET statement_timeout = '60s';

REVOKE UPDATE ("kinds", "wording") ON TABLE "legal"."marketing_consents" FROM "mondapac_app";
ALTER TABLE "legal"."marketing_consent_changes" DROP COLUMN "wording", DROP COLUMN "kinds";
ALTER TABLE "legal"."marketing_consents" DROP COLUMN "wording", DROP COLUMN "kinds";
