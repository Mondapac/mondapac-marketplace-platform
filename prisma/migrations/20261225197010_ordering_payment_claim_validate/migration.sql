SET lock_timeout = '5s';
-- Validates the CHECK 20261225197000 added NOT VALID, in a transaction of its own (SHARE UPDATE
-- EXCLUSIVE: orders keep being written during the scan).
ALTER TABLE "ordering"."orders" VALIDATE CONSTRAINT "orders_payment_finish_check";
