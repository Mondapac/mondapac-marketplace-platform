SET lock_timeout = '5s';
-- Marketing 3.1c: validates the CHECK 20261225166200 added NOT VALID, in a transaction of its own
-- (SHARE UPDATE EXCLUSIVE: orders keep being written during the scan).
ALTER TABLE "ordering"."orders" VALIDATE CONSTRAINT "orders_captured_source_check";
