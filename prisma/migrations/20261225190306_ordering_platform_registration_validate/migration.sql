SET lock_timeout = '5s';

-- In its own transaction, after the columns: a scan under SHARE UPDATE EXCLUSIVE, so orders go on.
ALTER TABLE "ordering"."orders" VALIDATE CONSTRAINT "orders_platform_registration_check";
