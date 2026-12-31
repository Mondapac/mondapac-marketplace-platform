-- Reverses 20261225197240_platform_rate_limit_admin_audit_entry: the counters of the class go first, so
-- the narrower CHECK holds again.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

DELETE FROM "platform"."rate_limit_counters" WHERE "key" LIKE 'admin-audit-entry:%';
ALTER TABLE "platform"."rate_limit_counters"
  DROP CONSTRAINT "rate_limit_counters_key_check",
  ADD CONSTRAINT "rate_limit_counters_key_check"
    CHECK ("key" ~ '^(anonymous-identity|public-media|public-search|public-catalogue|public-showcases|default|assistant-message|checkout-payment|admin-customer-password-reset|admin-customer-pii-reveal|assistant-photo|campaign-email-sample):[0-9a-f]{64}$');
