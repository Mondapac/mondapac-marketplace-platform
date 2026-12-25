-- Reverses 20261225177100_marketing_campaign_emails: the grants and the tables, then the
-- sample counters, so the narrower CHECK holds again. The counters come last: every request counted
-- in the database waits for that lock. The emails and who got them are lost: switch
-- campaign emails off and stop every running one first.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

REVOKE ALL ON TABLE "marketing"."campaign_email_recipients" FROM "mondapac_app";
REVOKE ALL ON TABLE "marketing"."campaign_emails" FROM "mondapac_app";
DROP TABLE "marketing"."campaign_email_recipients";
DROP TABLE "marketing"."campaign_emails";

DELETE FROM "platform"."rate_limit_counters" WHERE "key" LIKE 'campaign-email-sample:%';
ALTER TABLE "platform"."rate_limit_counters"
  DROP CONSTRAINT "rate_limit_counters_key_check",
  ADD CONSTRAINT "rate_limit_counters_key_check"
    CHECK ("key" ~ '^(anonymous-identity|public-media|public-search|public-catalogue|public-showcases|default|assistant-message|checkout-payment|admin-customer-password-reset|admin-customer-pii-reveal|assistant-photo):[0-9a-f]{64}$');
