-- Rollback: first stop or unschedule every phone notification and switch
-- marketing.campaignEmails.pushMode off, then roll the code back, then run this. The older code would
-- read a push row as an email without its texts, so the rows go, with who got them.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

DELETE FROM "marketing"."campaign_email_recipients" AS "r"
  USING "marketing"."campaign_emails" AS "e"
  WHERE "e"."market_id" = "r"."market_id" AND "e"."id" = "r"."email_id" AND "e"."channel" = 'push';
DELETE FROM "marketing"."campaign_emails" WHERE "channel" = 'push';

ALTER TABLE "marketing"."campaign_emails" DROP CONSTRAINT "campaign_emails_channel_check";
ALTER TABLE "marketing"."campaign_emails" DROP COLUMN "channel";
