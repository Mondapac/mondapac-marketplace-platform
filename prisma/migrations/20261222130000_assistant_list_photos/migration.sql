-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- "Read photo of a list" (buyer assistant stage 3, S3-B2): off until an admin switches it on, with
-- the photos a guest and a signed-in customer may send in an hour (0 to 20). Rows written before
-- these columns existed read as off with the default limits. Insert-only table: no grant changes.
ALTER TABLE "assistant"."settings"
  ADD COLUMN "list_photos" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "guest_photo_limit" SMALLINT NOT NULL DEFAULT 2,
  ADD COLUMN "customer_photo_limit" SMALLINT NOT NULL DEFAULT 5,
  ADD CONSTRAINT "settings_guest_photo_limit_check" CHECK ("guest_photo_limit" BETWEEN 0 AND 20),
  ADD CONSTRAINT "settings_customer_photo_limit_check" CHECK ("customer_photo_limit" BETWEEN 0 AND 20);

-- The photo counters per guest token, origin and account (one-hour windows) share the table of
-- the per-origin limiter: the key CHECK lists the class.
ALTER TABLE "platform"."rate_limit_counters"
  DROP CONSTRAINT "rate_limit_counters_key_check",
  ADD CONSTRAINT "rate_limit_counters_key_check"
    CHECK ("key" ~ '^(anonymous-identity|public-media|public-search|public-catalogue|public-showcases|default|assistant-message|checkout-payment|admin-customer-password-reset|admin-customer-pii-reveal|assistant-photo):[0-9a-f]{64}$');
