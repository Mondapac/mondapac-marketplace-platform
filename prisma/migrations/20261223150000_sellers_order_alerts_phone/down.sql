-- Reverses 20261223150000_sellers_order_alerts_phone. Loses which shops turned phone notifications off:
-- they follow the platform again. The column's grant goes with it.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "sellers"."seller_order_alerts" DROP COLUMN "phone_notifications";
