-- Marketing plan PR 0.8, part 1: what each discount of an order took from each seller's part of it.
-- `promotions.redemptions` holds one row per order and discount; the price engine knows which
-- seller's lines or delivery a discount lowered, and nothing kept it. Written in the unit of the
-- redemption, read by reporting. A new, empty table: no lock on existing rows beyond the foreign key.
SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "promotions"."redemption_seller_shares" (
    "market_id" VARCHAR(8) NOT NULL,
    "order_id" UUID NOT NULL,
    "promotion_key" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "on_delivery" BOOLEAN NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "seller_share_minor" BIGINT NOT NULL,
    "platform_share_minor" BIGINT NOT NULL,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "redemption_seller_shares_pkey" PRIMARY KEY ("market_id","order_id","promotion_key","seller_id")
);

-- AddForeignKey
ALTER TABLE "promotions"."redemption_seller_shares" ADD CONSTRAINT "redemption_seller_shares_redemption_fkey" FOREIGN KEY ("market_id", "order_id", "promotion_key") REFERENCES "promotions"."redemptions"("market_id", "order_id", "promotion_key") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written: the CHECKs, the guards and the grants.
ALTER TABLE "promotions"."redemption_seller_shares"
  ADD CONSTRAINT "redemption_seller_shares_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "redemption_seller_shares_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "redemption_seller_shares_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  -- The order's head row holds no discount, so it is never split.
  ADD CONSTRAINT "redemption_seller_shares_key_check" CHECK ("promotion_key" <> 'order'),
  ADD CONSTRAINT "redemption_seller_shares_amounts_check" CHECK (
    "amount_minor" >= 1 AND "seller_share_minor" >= 0 AND "platform_share_minor" >= 0
    AND "seller_share_minor" + "platform_share_minor" = "amount_minor");

-- What was recorded at the checkout never changes and is never deleted, for every role. Whether the
-- discount still stands is the status of its redemption.
CREATE TRIGGER "redemption_seller_shares_no_change" BEFORE UPDATE OR DELETE ON "promotions"."redemption_seller_shares"
  FOR EACH ROW EXECUTE FUNCTION "promotions"."reject_mutation"();
CREATE TRIGGER "redemption_seller_shares_no_truncate" BEFORE TRUNCATE ON "promotions"."redemption_seller_shares"
  FOR EACH STATEMENT EXECUTE FUNCTION "promotions"."reject_mutation"();

GRANT SELECT, INSERT ON TABLE "promotions"."redemption_seller_shares" TO "mondapac_app";
