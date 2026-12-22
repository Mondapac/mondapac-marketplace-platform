-- Reverses 20261222190000_assistant_list_photos: the photo counters go first, so the narrower
-- CHECK holds again; then the columns are dropped (a version that had the switch on reads as off).
SET lock_timeout = '5s';
SET statement_timeout = '60s';

DELETE FROM "platform"."rate_limit_counters" WHERE "key" LIKE 'assistant-photo:%';
ALTER TABLE "platform"."rate_limit_counters"
  DROP CONSTRAINT "rate_limit_counters_key_check",
  ADD CONSTRAINT "rate_limit_counters_key_check"
    CHECK ("key" ~ '^(anonymous-identity|public-media|public-search|public-catalogue|public-showcases|default|assistant-message|checkout-payment|admin-customer-password-reset|admin-customer-pii-reveal):[0-9a-f]{64}$');

ALTER TABLE "assistant"."settings"
  DROP COLUMN "list_photos",
  DROP COLUMN "guest_photo_limit",
  DROP COLUMN "customer_photo_limit";
