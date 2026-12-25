-- Validates the wider key CHECK of 20261225177100 under a lock that lets reads and writes go on.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "platform"."rate_limit_counters" VALIDATE CONSTRAINT "rate_limit_counters_key_check";
