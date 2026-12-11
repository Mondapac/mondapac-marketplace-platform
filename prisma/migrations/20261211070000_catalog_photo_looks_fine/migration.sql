SET lock_timeout = '5s';
-- Catalog: photo studio phase 3d-2, «Looks fine». An admin who has seen a photo's quality warnings
-- and accepts it marks it from the product version review: the photo then leaves the Work queue
-- row «Photo needs attention» and the Products list filter photo=needs-attention. One row per
-- marked photo: inserted to mark, deleted to take the mark back. The quality row stays written
-- once (its trigger refuses UPDATE), and a photo's bytes never change (a new picture is a new photo,
-- checked again), so the mark lasts until the photo is replaced; it goes with the photo by the
-- cascade. Who and when are also in the audit log.

-- CreateTable
CREATE TABLE "catalog"."product_image_looks_fine" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "image_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "marked_at" TIMESTAMPTZ(6) NOT NULL,
    "marked_by_account_id" UUID NOT NULL,

    CONSTRAINT "product_image_looks_fine_pkey" PRIMARY KEY ("market_id","image_id")
);

-- AddForeignKey
ALTER TABLE "catalog"."product_image_looks_fine" ADD CONSTRAINT "product_image_looks_fine_market_id_image_id_product_id_fkey" FOREIGN KEY ("market_id", "image_id", "product_id") REFERENCES "catalog"."product_images"("market_id", "id", "product_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- Hand-written checks.
ALTER TABLE "catalog"."product_image_looks_fine"
  ADD CONSTRAINT "product_image_looks_fine_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "product_image_looks_fine_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$');

-- A mark is inserted or deleted, never changed. The account is identity's id: no foreign key
-- (another module).
GRANT SELECT, INSERT, DELETE ON TABLE "catalog"."product_image_looks_fine" TO "mondapac_app";
