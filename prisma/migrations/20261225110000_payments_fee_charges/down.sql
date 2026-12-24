-- Reverts 20261225110000_payments_fee_charges. The fees are lost here but stay at Stripe: the
-- backfill reads them again after the migration is applied once more.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

REVOKE ALL ON "payments"."fee_backfill" FROM "mondapac_app";
REVOKE ALL ON "payments"."fee_reads" FROM "mondapac_app";
REVOKE ALL ON "payments"."fee_charges" FROM "mondapac_app";

DROP TABLE "payments"."fee_backfill";
DROP TABLE "payments"."fee_reads";
DROP TABLE "payments"."fee_charges";
