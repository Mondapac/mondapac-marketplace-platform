SET lock_timeout = '5s';
-- Catalog: photo studio phase 2d. A seller's background removals count against the monthly quota
-- of its membership (`catalog.photo-studio`). The first cutout the photo worker starts for a photo
-- of a seller's product writes one insert-only row here; the photo never counts again, however
-- often it is processed (a retry, a new settings version, Re-process all). The month is the first
-- day of the Market's calendar month the count fell in. Platform products have no quota and no row.

-- CreateTable
CREATE TABLE "catalog"."photo_studio_seller_cutouts" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "image_id" UUID NOT NULL,
    "seller_id" UUID NOT NULL,
    "month" DATE NOT NULL,
    "counted_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "photo_studio_seller_cutouts_pkey" PRIMARY KEY ("market_id","image_id")
);

-- The quota's count: the photos of a seller counted in a month.
CREATE INDEX "photo_studio_seller_cutouts_market_id_seller_id_month_idx" ON "catalog"."photo_studio_seller_cutouts"("market_id", "seller_id", "month");

-- No foreign key to the photo on purpose: a seller may delete a photo, and the count must stay
-- (upload, cutout, delete must not give the month's quota back). The seller id is another
-- module's id (sellers), so it has no foreign key either.

-- Hand-written checks.
ALTER TABLE "catalog"."photo_studio_seller_cutouts"
  ADD CONSTRAINT "photo_studio_seller_cutouts_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "photo_studio_seller_cutouts_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "photo_studio_seller_cutouts_month_check" CHECK (EXTRACT(DAY FROM "month") = 1);

-- A count is written once: the triggers refuse UPDATE and TRUNCATE, and the application has no
-- DELETE grant (as photo_studio_cutout_runs).
CREATE TRIGGER "photo_studio_seller_cutouts_no_update" BEFORE UPDATE
  ON "catalog"."photo_studio_seller_cutouts"
  FOR EACH ROW EXECUTE FUNCTION "catalog"."reject_mutation"();
CREATE TRIGGER "photo_studio_seller_cutouts_no_truncate" BEFORE TRUNCATE
  ON "catalog"."photo_studio_seller_cutouts"
  FOR EACH STATEMENT EXECUTE FUNCTION "catalog"."reject_mutation"();

GRANT SELECT, INSERT ON TABLE "catalog"."photo_studio_seller_cutouts" TO "mondapac_app";
