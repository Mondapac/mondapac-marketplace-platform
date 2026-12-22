-- Reverses 20261222141000_assistant_order_status_setting: drops the column. A version that had
-- the switch on then reads as off.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "assistant"."settings" DROP COLUMN "order_status";
