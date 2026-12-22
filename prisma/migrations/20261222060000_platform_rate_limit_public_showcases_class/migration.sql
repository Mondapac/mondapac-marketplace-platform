-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- The storefront showcases read (GET search/showcases, showcases design v5 section 8) has its own
-- per-origin limit class (public-showcases; Hassan, design review better 1), so its limit is tuned
-- apart from the text search and the default. The key CHECK lists the class.
ALTER TABLE "platform"."rate_limit_counters"
  DROP CONSTRAINT "rate_limit_counters_key_check",
  ADD CONSTRAINT "rate_limit_counters_key_check"
    CHECK ("key" ~ '^(anonymous-identity|public-media|public-search|public-catalogue|public-showcases|default|assistant-message|checkout-payment|admin-customer-password-reset|admin-customer-pii-reveal):[0-9a-f]{64}$');
