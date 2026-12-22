-- Reverses 20261222140000_assistant_buyer_services_settings: drops the three columns. A version
-- that had a switch on then reads as off.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "assistant"."settings"
  DROP COLUMN "offers_list",
  DROP COLUMN "review_summaries",
  DROP COLUMN "delivery_area_check";
