SET lock_timeout = '5s';
-- Promotions: per-seller free delivery (summary seller link PR 4). The Market's free-delivery mode
-- (whole cart, the default, or per seller) with the per-seller default threshold, and a seller's
-- own threshold. Two new, empty tables; nothing existing changes.

-- CreateTable
CREATE TABLE "promotions"."free_shipping_modes" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "seller_default_minor" BIGINT NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by_account_id" UUID NOT NULL,

    CONSTRAINT "free_shipping_modes_pkey" PRIMARY KEY ("market_id")
);

-- CreateTable
CREATE TABLE "promotions"."seller_free_shipping_thresholds" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "threshold_minor" BIGINT NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by_account_id" UUID NOT NULL,

    CONSTRAINT "seller_free_shipping_thresholds_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "seller_free_shipping_thresholds_market_id_seller_id_key" ON "promotions"."seller_free_shipping_thresholds"("market_id", "seller_id");

-- Hand-written checks.
ALTER TABLE "promotions"."free_shipping_modes"
  ADD CONSTRAINT "free_shipping_modes_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "free_shipping_modes_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "free_shipping_modes_mode_check" CHECK ("mode" IN ('WHOLE_CART', 'PER_SELLER')),
  ADD CONSTRAINT "free_shipping_modes_default_check" CHECK ("seller_default_minor" >= 1);

ALTER TABLE "promotions"."seller_free_shipping_thresholds"
  ADD CONSTRAINT "seller_free_shipping_thresholds_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "seller_free_shipping_thresholds_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "seller_free_shipping_thresholds_amount_check" CHECK ("threshold_minor" >= 1);

-- Like the other settings rows, the mode is changed, never deleted or truncated, whoever asks. A
-- seller's own threshold can return to the default, so that table allows DELETE (like a zone's).
CREATE TRIGGER "free_shipping_modes_no_delete" BEFORE DELETE ON "promotions"."free_shipping_modes"
  FOR EACH ROW EXECUTE FUNCTION "promotions"."reject_mutation"();
CREATE TRIGGER "free_shipping_modes_no_truncate" BEFORE TRUNCATE ON "promotions"."free_shipping_modes"
  FOR EACH STATEMENT EXECUTE FUNCTION "promotions"."reject_mutation"();

-- The mode row is inserted once and then only its values move; a seller's row is set, changed or
-- removed (the seller returns to the default), like a zone's threshold.
GRANT SELECT, INSERT ON TABLE "promotions"."free_shipping_modes" TO "mondapac_app";
GRANT UPDATE ("mode", "seller_default_minor", "updated_at", "updated_by_account_id") ON TABLE "promotions"."free_shipping_modes" TO "mondapac_app";
GRANT SELECT, INSERT, DELETE ON TABLE "promotions"."seller_free_shipping_thresholds" TO "mondapac_app";
GRANT UPDATE ("threshold_minor", "updated_at", "updated_by_account_id") ON TABLE "promotions"."seller_free_shipping_thresholds" TO "mondapac_app";
