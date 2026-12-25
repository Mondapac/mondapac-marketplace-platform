-- The channel of a campaign email (marketing plan PR 5.5; docs/modules/marketing/campaign-emails.md):
-- email, or push for a notification on the devices of customers. A new column with a constant
-- default does not rewrite the table, and the check is validated on at most a few hundred rows. The
-- application may not change it: it has no UPDATE right on a column that no GRANT names.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- AlterTable
ALTER TABLE "marketing"."campaign_emails" ADD COLUMN "channel" TEXT NOT NULL DEFAULT 'email';

-- Hand-written.
ALTER TABLE "marketing"."campaign_emails"
  ADD CONSTRAINT "campaign_emails_channel_check" CHECK ("channel" IN ('email', 'push'));
