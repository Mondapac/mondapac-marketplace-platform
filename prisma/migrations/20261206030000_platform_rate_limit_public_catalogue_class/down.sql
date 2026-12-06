-- Reverses 20261206030000_platform_rate_limit_public_catalogue_class: the public-catalogue counters
-- go first, so the narrower CHECK holds again.
DELETE FROM "platform"."rate_limit_counters" WHERE "key" LIKE 'public-catalogue:%';
ALTER TABLE "platform"."rate_limit_counters"
  DROP CONSTRAINT "rate_limit_counters_key_check",
  ADD CONSTRAINT "rate_limit_counters_key_check"
    CHECK ("key" ~ '^(anonymous-identity|public-media|public-search|default|assistant-message|checkout-payment|admin-customer-password-reset|admin-customer-pii-reveal):[0-9a-f]{64}$');
