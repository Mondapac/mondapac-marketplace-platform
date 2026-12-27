SET lock_timeout = '5s';

BEGIN;

DROP INDEX "sellers"."store_status_periods_market_id_seller_id_last_date_closed_idx";
DROP INDEX "pricing"."special_price_records_market_id_series_id_ends_at_live_idx";
DROP INDEX "pricing"."regular_price_records_market_id_series_id_effective_to_live_idx";

COMMIT;

RESET lock_timeout;
