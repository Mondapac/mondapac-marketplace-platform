-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- The buyer-site translation catalogue (languages/catalogue routes) has its own per-origin limit
-- class (public-catalogue; ADR-0057 decision 10, reviewers of build phase 5), so its limit is tuned
-- apart from the default. The key CHECK lists the class.
ALTER TABLE "platform"."rate_limit_counters"
  DROP CONSTRAINT "rate_limit_counters_key_check",
  ADD CONSTRAINT "rate_limit_counters_key_check"
    CHECK ("key" ~ '^(anonymous-identity|public-media|public-search|public-catalogue|default|assistant-message|checkout-payment|admin-customer-password-reset|admin-customer-pii-reveal):[0-9a-f]{64}$');
