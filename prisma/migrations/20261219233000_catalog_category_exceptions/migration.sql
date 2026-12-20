-- Per-seller category exceptions (business activities v2 phase 4; FE-167). An admin opens a level 1
-- or 2 category branch for one seller outside that seller's business activities, with a reason and
-- an optional end. The seller's category scope includes it while it has not ended. One row per
-- seller and category; removing it deletes the row. The seller is a plain id (no foreign key across
-- schemas). Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "catalog"."category_exceptions" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "ends_at" TIMESTAMPTZ(6),
    "created_by_account_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "category_exceptions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "category_exceptions_market_id_category_id_idx" ON "catalog"."category_exceptions"("market_id", "category_id");

-- CreateIndex
CREATE UNIQUE INDEX "category_exceptions_market_id_seller_id_category_id_key" ON "catalog"."category_exceptions"("market_id", "seller_id", "category_id");

-- CreateIndex
CREATE UNIQUE INDEX "category_exceptions_market_id_id_key" ON "catalog"."category_exceptions"("market_id", "id");

-- AddForeignKey
ALTER TABLE "catalog"."category_exceptions" ADD CONSTRAINT "category_exceptions_market_id_category_id_fkey" FOREIGN KEY ("market_id", "category_id") REFERENCES "catalog"."platform_categories"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written: CHECKs.
ALTER TABLE "catalog"."category_exceptions"
  ADD CONSTRAINT "category_exceptions_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "category_exceptions_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "category_exceptions_reason_check" CHECK (
    char_length("reason") BETWEEN 1 AND 300 AND "reason" = btrim("reason")
    AND "reason" !~ '[[:cntrl:]]'),
  ADD CONSTRAINT "category_exceptions_ends_at_check" CHECK (
    "ends_at" IS NULL OR "ends_at" > "created_at");

-- Grants (least privilege). A row is added or removed, never changed.
GRANT SELECT, INSERT, DELETE ON TABLE "catalog"."category_exceptions" TO "mondapac_app";
