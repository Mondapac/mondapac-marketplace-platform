-- Reverses 20261225141020_sellers_store_status. Drops every busy time, pause and closing, past ones
-- too: a store closed for days is open again. Turn ordering's store hours switch off first (ADR-0064).
SET lock_timeout = '5s';
SET statement_timeout = '60s';

DROP TABLE "sellers"."store_status_periods";
