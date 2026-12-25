SET lock_timeout = '5s';

-- In its own transaction, after the columns: a scan under SHARE UPDATE EXCLUSIVE, so orders go on.
ALTER TABLE "ordering"."seller_orders" VALIDATE CONSTRAINT "seller_orders_registration_check";
