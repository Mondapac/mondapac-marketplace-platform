-- Admin-managed Service areas, phase 4 (ADR-0060 decision 7; design admin/service-areas-editor v2,
-- owner «ساخت» 18 Dec 2026): sellers follow their postcode. `seller_files` keeps the operating
-- address only as ciphertext, so the clear postcode of that address is stored beside it, written
-- with the address (like `business_file_revisions.operating_postcode`), so an area change can
-- recompute each seller's `service_area_code` without opening sealed content. NULL until the
-- seller saves the address again or the fill job (`sellers.fill-operating-postcodes`) reads it; a
-- seller whose address cannot be read keeps NULL and its code. The table-level UPDATE grant of
-- slice 1 already covers the column.
SET lock_timeout = '5s';

ALTER TABLE "sellers"."seller_files" ADD COLUMN "operating_postcode" TEXT;

ALTER TABLE "sellers"."seller_files"
  ADD CONSTRAINT "seller_files_operating_postcode_check" CHECK (
    "operating_postcode" IS NULL OR "operating_postcode" ~ '^[0-9A-Za-z -]{1,16}$');

-- An area change reads the Market's sellers by postcode (per Market, as the ADR says); only rows
-- that have one (Mojtaba review of PR 1995: partial, smaller).
CREATE INDEX "seller_files_market_id_operating_postcode_idx"
  ON "sellers"."seller_files" ("market_id", "operating_postcode")
  WHERE "operating_postcode" IS NOT NULL;

-- The fill job's page: files with an address and no postcode yet, in seller id order. Empties as
-- the job runs (Mojtaba review of PR 1995).
CREATE INDEX "seller_files_market_id_seller_id_unfilled_idx"
  ON "sellers"."seller_files" ("market_id", "seller_id")
  WHERE "operating_postcode" IS NULL AND "address_ciphertext" IS NOT NULL;
