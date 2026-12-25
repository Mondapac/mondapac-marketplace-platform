SET lock_timeout = '5s';
-- Marketing 3.1b part 2: validates the CHECKs 20261225166100 added NOT VALID, in a transaction of its
-- own (SHARE UPDATE EXCLUSIVE: orders and refunds keep being written during the scan).
ALTER TABLE "ordering"."orders" VALIDATE CONSTRAINT "orders_credit_finish_check";
ALTER TABLE "ordering"."refunds" VALIDATE CONSTRAINT "refunds_credit_alerted_check";
