-- Product links (related products phase 5): the related products an admin picks for a PLATFORM
-- product's page, read by the showcase source `picked`. Hand-ordered, at most 12 per product.
-- Nothing is backfilled: an admin picks the links. Safety: a blocked statement fails, not queues.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "catalog"."product_links" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "product_id" UUID NOT NULL,
    "linked_product_id" UUID NOT NULL,
    "position" SMALLINT NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "product_links_pkey" PRIMARY KEY ("market_id","product_id","linked_product_id")
);

-- CreateIndex
CREATE INDEX "product_links_market_id_linked_product_id_idx" ON "catalog"."product_links"("market_id", "linked_product_id");

-- CreateIndex
CREATE UNIQUE INDEX "product_links_market_id_product_id_position_key" ON "catalog"."product_links"("market_id", "product_id", "position");

-- AddForeignKey
ALTER TABLE "catalog"."product_links" ADD CONSTRAINT "product_links_market_id_product_id_fkey" FOREIGN KEY ("market_id", "product_id") REFERENCES "catalog"."products"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "catalog"."product_links" ADD CONSTRAINT "product_links_market_id_linked_product_id_fkey" FOREIGN KEY ("market_id", "linked_product_id") REFERENCES "catalog"."products"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written: CHECKs. A product never links to itself; positions 0 to 11 with the unique above
-- cap a list at 12 links (MAX_PRODUCT_LINKS) whatever the application does.
ALTER TABLE "catalog"."product_links"
  ADD CONSTRAINT "product_links_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "product_links_not_self_check" CHECK ("product_id" <> "linked_product_id"),
  ADD CONSTRAINT "product_links_position_check" CHECK ("position" BETWEEN 0 AND 11);

-- Grants (database-designer). A list is replaced as a whole: its rows are deleted and inserted
-- again, never updated.
GRANT SELECT, INSERT, DELETE ON TABLE "catalog"."product_links" TO "mondapac_app";
