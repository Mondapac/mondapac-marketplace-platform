-- Seller assistant build phase 1, PR 4 (seller assistant design sections 3, 10 and 12): the
-- ChangeSet engine's store. A change set is a seller user's suggested values for their own Offers
-- (or new draft Offers from a price list), owned by one seller user in one conversation of one
-- Market, alive 30 minutes, each row used at most once by a save. Two new empty tables: no lock on
-- an existing table beyond the brief SHARE ROW EXCLUSIVE of the foreign key to conversations.
SET lock_timeout = '5s';
SET statement_timeout = '60s';
-- CreateTable
CREATE TABLE "assistant"."change_sets" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "kind" VARCHAR(16) NOT NULL,
    "prompt_version" VARCHAR(32) NOT NULL,
    "row_count" SMALLINT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "discarded_at" TIMESTAMPTZ(6),

    CONSTRAINT "change_sets_pkey" PRIMARY KEY ("market_id","id")
);

-- CreateTable
CREATE TABLE "assistant"."change_set_rows" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "change_set_id" UUID NOT NULL,
    "row_no" SMALLINT NOT NULL,
    "target_kind" VARCHAR(16) NOT NULL,
    "target_key" VARCHAR(160) NOT NULL,
    "offer_id" UUID,
    "product_id" UUID,
    "variant_id" UUID NOT NULL,
    "source_id" UUID,
    "before_value" BIGINT,
    "after_value" BIGINT NOT NULL,
    "currency" CHAR(3),
    "base_version" INTEGER,
    "source_line" INTEGER,
    "used_at" TIMESTAMPTZ(6),

    CONSTRAINT "change_set_rows_pkey" PRIMARY KEY ("market_id","change_set_id","row_no")
);

-- CreateIndex
CREATE INDEX "change_sets_market_id_seller_id_expires_at_idx" ON "assistant"."change_sets"("market_id", "seller_id", "expires_at");

-- CreateIndex
CREATE INDEX "change_sets_market_id_expires_at_idx" ON "assistant"."change_sets"("market_id", "expires_at");

-- CreateIndex
CREATE INDEX "change_sets_market_id_conversation_id_idx" ON "assistant"."change_sets"("market_id", "conversation_id");

-- CreateIndex
CREATE UNIQUE INDEX "change_set_rows_market_id_change_set_id_target_key_key" ON "assistant"."change_set_rows"("market_id", "change_set_id", "target_key");

-- AddForeignKey
ALTER TABLE "assistant"."change_sets" ADD CONSTRAINT "change_sets_market_id_conversation_id_fkey" FOREIGN KEY ("market_id", "conversation_id") REFERENCES "assistant"."conversations"("market_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "assistant"."change_set_rows" ADD CONSTRAINT "change_set_rows_market_id_change_set_id_fkey" FOREIGN KEY ("market_id", "change_set_id") REFERENCES "assistant"."change_sets"("market_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;


-- Hand-written: scope, shape and value checks.
ALTER TABLE "assistant"."change_sets"
  ADD CONSTRAINT "change_sets_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "change_sets_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "change_sets_kind_check" CHECK ("kind" IN ('price-list', 'bulk-edit')),
  ADD CONSTRAINT "change_sets_prompt_version_check"
    CHECK ("prompt_version" ~ '^[a-z0-9][a-z0-9.-]{0,31}$'),
  ADD CONSTRAINT "change_sets_row_count_check" CHECK ("row_count" BETWEEN 1 AND 2000),
  -- The lifetime is fixed: 30 minutes from creation, never extended.
  ADD CONSTRAINT "change_sets_expiry_check"
    CHECK ("expires_at" = "created_at" + INTERVAL '30 minutes'),
  ADD CONSTRAINT "change_sets_discarded_check"
    CHECK ("discarded_at" IS NULL OR "discarded_at" >= "created_at");

ALTER TABLE "assistant"."change_set_rows"
  ADD CONSTRAINT "change_set_rows_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "change_set_rows_row_no_check" CHECK ("row_no" BETWEEN 1 AND 2000),
  -- Each kind names exactly its own target ids.
  ADD CONSTRAINT "change_set_rows_target_check" CHECK (
    ("target_kind" = 'offer-price' AND "offer_id" IS NOT NULL AND "product_id" IS NULL
       AND "source_id" IS NULL)
    OR ("target_kind" = 'offer-stock' AND "offer_id" IS NOT NULL AND "product_id" IS NULL
       AND "source_id" IS NOT NULL)
    OR ("target_kind" IN ('draft-price', 'draft-stock') AND "offer_id" IS NULL
       AND "product_id" IS NOT NULL AND "source_id" IS NULL
       AND "before_value" IS NULL AND "base_version" IS NULL)),
  -- Prices: a currency and a positive amount. Stock: no currency, a count from 0.
  ADD CONSTRAINT "change_set_rows_value_check" CHECK (
    CASE WHEN "target_kind" IN ('offer-price', 'draft-price')
      THEN "currency" IS NOT NULL AND "currency" ~ '^[A-Z]{3}$' AND "after_value" BETWEEN 1 AND 1000000000
           AND ("before_value" IS NULL OR "before_value" >= 0)
      ELSE "currency" IS NULL AND "after_value" BETWEEN 0 AND 1000000
           AND ("before_value" IS NULL OR "before_value" >= 0)
    END),
  ADD CONSTRAINT "change_set_rows_base_version_check"
    CHECK ("base_version" IS NULL OR "base_version" >= 0),
  ADD CONSTRAINT "change_set_rows_source_line_check"
    CHECK ("source_line" IS NULL OR "source_line" >= 1);

-- Grants. A set is written once with its rows; the seller may discard it (discarded_at) and a save
-- uses a row (used_at); the hourly purge deletes expired sets, and their rows go with them.
GRANT SELECT, INSERT, UPDATE ("discarded_at"), DELETE ON TABLE "assistant"."change_sets" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("used_at") ON TABLE "assistant"."change_set_rows" TO "mondapac_app";
