-- The records of the audit log an admin opens are counted per hour (class admin-audit-entry;
-- docs/design/domain/platform-audit.md section 10). The next migration validates the CHECK, so this
-- one does not read the table under its lock.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "platform"."rate_limit_counters"
  DROP CONSTRAINT "rate_limit_counters_key_check",
  ADD CONSTRAINT "rate_limit_counters_key_check"
    CHECK ("key" ~ '^(anonymous-identity|public-media|public-search|public-catalogue|public-showcases|default|assistant-message|checkout-payment|admin-customer-password-reset|admin-customer-pii-reveal|assistant-photo|campaign-email-sample|admin-audit-entry):[0-9a-f]{64}$') NOT VALID;
