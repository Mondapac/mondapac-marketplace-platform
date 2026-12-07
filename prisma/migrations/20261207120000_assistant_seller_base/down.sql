-- Reverses 20261207120000_assistant_seller_base. A seller conversation (and its messages) cannot
-- survive the down: they are deleted first, so the buyer checks hold again.
SET lock_timeout = '5s';

DELETE FROM "assistant"."conversations" WHERE "seller_id" IS NOT NULL;

ALTER TABLE "assistant"."messages"
  DROP CONSTRAINT "messages_role_check",
  ADD CONSTRAINT "messages_role_check" CHECK ("role" IN ('buyer', 'assistant'));

ALTER TABLE "assistant"."conversations" DROP CONSTRAINT "conversations_seller_check";
ALTER TABLE "assistant"."conversations" DROP COLUMN "seller_id";

DROP TABLE "assistant"."seller_spend_days";
DROP TABLE "assistant"."seller_usage_months";
DROP TABLE "assistant"."seller_settings";
