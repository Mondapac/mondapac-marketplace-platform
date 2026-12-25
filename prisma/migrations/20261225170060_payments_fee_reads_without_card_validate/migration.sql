SET lock_timeout = '5s';
-- Marketing 3.1c: validates the CHECK 20261225170010 widened, in a transaction of its own (SHARE UPDATE
-- EXCLUSIVE: fee reads keep being written during the scan).
ALTER TABLE "payments"."fee_reads" VALIDATE CONSTRAINT "fee_reads_provider_ref_check";
