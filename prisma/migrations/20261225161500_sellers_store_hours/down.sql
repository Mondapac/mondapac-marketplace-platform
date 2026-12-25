-- Reverses 20261225161500_sellers_store_hours. Drops every store's own hours and special days: the
-- stores follow the Market's hours again. Turn ordering's store hours switch off first (ADR-0064).
SET lock_timeout = '5s';
SET statement_timeout = '60s';

DROP TABLE "sellers"."store_special_day_periods";
DROP TABLE "sellers"."store_special_days";
DROP TABLE "sellers"."store_hours_periods";
DROP TABLE "sellers"."store_hours";
