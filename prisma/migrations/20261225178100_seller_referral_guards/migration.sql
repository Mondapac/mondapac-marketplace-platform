-- Marketing plan PR 3.6, part 2: what must be right before a shop referral is rewarded. Additive: the
-- running version writes neither the new column (its default is "nothing waits") nor the new table.
-- Turn `marketing.sellerReferral` on only once every API and worker runs this version: the one before
-- marks a refund Mondapac paid for as handled without keeping its goods.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- AlterTable: the reasons only an admin may settle; a later comparison never takes them away.
ALTER TABLE "marketing"."seller_referrals" ADD COLUMN "identity_holds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

-- CreateTable: a refund Mondapac paid for has no ledger row, so what it took back is kept here.
CREATE TABLE "commission_payouts"."platform_borne_refunds" (
    "market_id" VARCHAR(8) NOT NULL,
    "refund_id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "seller_order_id" UUID NOT NULL,
    "goods_amount" BIGINT NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "settled_at" TIMESTAMPTZ(6) NOT NULL,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "platform_borne_refunds_pkey" PRIMARY KEY ("market_id","refund_id")
);

-- CreateIndex
CREATE INDEX "platform_borne_refunds_market_id_seller_order_id_idx" ON "commission_payouts"."platform_borne_refunds"("market_id", "seller_order_id");

-- Hand-written: the new reasons, and which of them wait for an admin. A referral that waits for an
-- admin can never be reached.
ALTER TABLE "marketing"."seller_referrals"
  DROP CONSTRAINT "seller_referrals_hold_reasons_check",
  ADD CONSTRAINT "seller_referrals_hold_reasons_check" CHECK (
    "hold_reasons" <@ ARRAY['BUSINESS_UNKNOWN', 'BANK_ACCOUNT_UNKNOWN', 'BANK_ACCOUNT_CHANGED', 'OWNER_MAYBE_SAME',
      'OWNER_UNKNOWN', 'SHOP_NOT_SELLING', 'REFERRER_NOT_SELLING']::TEXT[]
    AND ("status" <> 'HELD' OR cardinality("hold_reasons") >= 1)
    AND ("goal_reached_at" IS NOT NULL OR cardinality("hold_reasons") = 0)),
  ADD CONSTRAINT "seller_referrals_identity_holds_check" CHECK (
    "identity_holds" <@ ARRAY['BUSINESS_UNKNOWN', 'BANK_ACCOUNT_UNKNOWN', 'BANK_ACCOUNT_CHANGED', 'OWNER_MAYBE_SAME',
      'OWNER_UNKNOWN']::TEXT[]
    AND ("status" <> 'HELD' OR "identity_holds" <@ "hold_reasons")
    AND ("status" <> 'REACHED' OR cardinality("identity_holds") = 0));

-- What is held now for such a doubt waits for an admin from here on.
UPDATE "marketing"."seller_referrals"
  SET "identity_holds" = array_remove(array_remove("hold_reasons", 'SHOP_NOT_SELLING'), 'REFERRER_NOT_SELLING')
  WHERE "status" = 'HELD';

ALTER TABLE "commission_payouts"."platform_borne_refunds"
  ADD CONSTRAINT "platform_borne_refunds_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "platform_borne_refunds_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "platform_borne_refunds_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "platform_borne_refunds_goods_amount_check" CHECK ("goods_amount" > 0);

-- Hand-written: insert-only, like the ledger.
CREATE TRIGGER "platform_borne_refunds_no_update" BEFORE UPDATE ON "commission_payouts"."platform_borne_refunds"
  FOR EACH ROW EXECUTE FUNCTION "commission_payouts"."reject_mutation"();
CREATE TRIGGER "platform_borne_refunds_no_delete" BEFORE DELETE ON "commission_payouts"."platform_borne_refunds"
  FOR EACH ROW EXECUTE FUNCTION "commission_payouts"."reject_mutation"();
CREATE TRIGGER "platform_borne_refunds_no_truncate" BEFORE TRUNCATE ON "commission_payouts"."platform_borne_refunds"
  FOR EACH STATEMENT EXECUTE FUNCTION "commission_payouts"."reject_mutation"();

GRANT SELECT, INSERT ON TABLE "commission_payouts"."platform_borne_refunds" TO "mondapac_app";
GRANT UPDATE ("identity_holds") ON TABLE "marketing"."seller_referrals" TO "mondapac_app";
