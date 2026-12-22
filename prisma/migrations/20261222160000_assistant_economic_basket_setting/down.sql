-- Reverses 20261222160000_assistant_economic_basket_setting: drops the column. A version that had
-- the switch on then reads as off.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "assistant"."settings" DROP COLUMN "economic_basket";
