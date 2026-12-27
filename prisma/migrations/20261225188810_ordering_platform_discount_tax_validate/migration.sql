-- Validates the check the previous migration (20261225188800) added NOT VALID, in a transaction of its
-- own: VALIDATE CONSTRAINT takes a SHARE UPDATE EXCLUSIVE lock, so checkout goes on meanwhile.
SET lock_timeout = '5s';
SET statement_timeout = '10min';

ALTER TABLE "ordering"."orders" VALIDATE CONSTRAINT "orders_platform_discount_tax_check";
