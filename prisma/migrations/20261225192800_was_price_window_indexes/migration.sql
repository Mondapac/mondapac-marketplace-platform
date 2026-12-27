-- The indexes of the reads that look back over a window (promotions' was-price rule) and of the price
-- in force now: a buyers' page then reads only the rows of that time, not the whole history of a seller
-- that changes its prices or closes its shop all day. The two of pricing are the ones its data design
-- (6.2) kept for this reader. Plain CREATE INDEX: writes to these tables wait until each is built.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;

CREATE INDEX "regular_price_records_market_id_series_id_effective_to_live_idx"
  ON "pricing"."regular_price_records" ("market_id", "series_id", "effective_to")
  WHERE "status" IN ('accepted', 'approved');

CREATE INDEX "special_price_records_market_id_series_id_ends_at_live_idx"
  ON "pricing"."special_price_records" ("market_id", "series_id", "ends_at")
  WHERE "status" IN ('accepted', 'approved', 'withdrawn');

CREATE INDEX "store_status_periods_market_id_seller_id_last_date_closed_idx"
  ON "sellers"."store_status_periods" ("market_id", "seller_id", "last_date")
  WHERE "kind" = 'closed';

COMMIT;

RESET statement_timeout;
RESET lock_timeout;
