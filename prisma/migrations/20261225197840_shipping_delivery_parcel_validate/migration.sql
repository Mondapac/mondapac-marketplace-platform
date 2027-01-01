SET lock_timeout = '5s';
-- Validates the CHECKs 20261225197830 added NOT VALID, in a transaction of its own (SHARE UPDATE
-- EXCLUSIVE: quotes and orders keep being written during the scan).
ALTER TABLE "shipping"."delivery_quotes" VALIDATE CONSTRAINT "delivery_quotes_parcel_check";
ALTER TABLE "ordering"."seller_orders" VALIDATE CONSTRAINT "seller_orders_delivery_parcel_check";
