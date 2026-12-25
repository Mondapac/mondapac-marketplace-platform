-- Reverses 20261225175950_marketing_friend_invite_source. The orders that came from an invite alone
-- have no place in the older table and are deleted; the others lose only the yes or no.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

DROP INDEX "marketing"."order_sources_market_id_recorded_at_idx";

DELETE FROM "marketing"."order_sources" WHERE "partner_id" IS NULL AND "link_id" IS NULL;

ALTER TABLE "marketing"."order_sources"
  DROP CONSTRAINT "order_sources_some_source_check",
  ADD CONSTRAINT "order_sources_some_source_check" CHECK ("partner_id" IS NOT NULL OR "link_id" IS NOT NULL);

ALTER TABLE "marketing"."order_sources" DROP COLUMN "friend_invite";
