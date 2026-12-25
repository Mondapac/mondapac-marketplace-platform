SET lock_timeout = '5s';
-- Marketing 3.1b: validates the CHECKs 20261225166000 added NOT VALID, in a transaction of its own.
-- VALIDATE CONSTRAINT takes a SHARE UPDATE EXCLUSIVE lock: orders and refunds keep being written
-- while the existing rows (none with credit) are scanned.
ALTER TABLE "ordering"."orders" VALIDATE CONSTRAINT "orders_credit_amount_check";
ALTER TABLE "ordering"."seller_orders" VALIDATE CONSTRAINT "seller_orders_credit_amount_check";
ALTER TABLE "ordering"."refunds" VALIDATE CONSTRAINT "refunds_credit_check";
ALTER TABLE "ordering"."refunds" VALIDATE CONSTRAINT "refunds_state_check";
