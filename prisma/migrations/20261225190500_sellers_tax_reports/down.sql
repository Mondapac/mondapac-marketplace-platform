-- Reverses 20261225190500_sellers_tax_reports. Lost: what sellers reported and how it ended. The periods
-- a report became stay.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

DROP TABLE "sellers"."tax_reports";
