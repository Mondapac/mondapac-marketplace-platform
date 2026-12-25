-- Marketing plan PR 3.2 (ADR-0065): who brought a buyer account and who brought a shop, one row
-- each. Additive: the running version neither reads nor writes these tables. The rows it already
-- has in "promotions" and "customers" are copied afterwards by the job
-- marketing.move-account-sources, through the modules' own reads, never by SQL across schemas.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "marketing"."account_sources" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "account_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "source_id" UUID NOT NULL,
    "claimed_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "account_sources_pkey" PRIMARY KEY ("market_id","account_id")
);

-- CreateTable
CREATE TABLE "marketing"."seller_sources" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "source_id" UUID NOT NULL,
    "claimed_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "seller_sources_pkey" PRIMARY KEY ("market_id","seller_id")
);

-- Hand-written: scope and shape checks. Nobody is their own source.
ALTER TABLE "marketing"."account_sources"
  ADD CONSTRAINT "account_sources_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "account_sources_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "account_sources_kind_check" CHECK ("kind" IN ('FRIEND', 'SELLER')),
  ADD CONSTRAINT "account_sources_source_id_check" CHECK ("source_id" <> "account_id");

ALTER TABLE "marketing"."seller_sources"
  ADD CONSTRAINT "seller_sources_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "seller_sources_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "seller_sources_kind_check" CHECK ("kind" IN ('SELLER')),
  ADD CONSTRAINT "seller_sources_source_id_check" CHECK ("source_id" <> "seller_id");

-- A referral of a buyer whom someone else brought is refused with its own reason.
ALTER TABLE "promotions"."referrals"
  DROP CONSTRAINT "referrals_reject_reason_check",
  ADD CONSTRAINT "referrals_reject_reason_check" CHECK (
    ("status" = 'REJECTED') = ("reject_reason" IS NOT NULL)
    AND ("reject_reason" IS NULL OR "reject_reason" IN ('SAME_HOUSEHOLD', 'SAME_PAYMENT', 'CAP_REACHED', 'BUDGET_EXHAUSTED', 'OTHER_SOURCE')));

-- Grants: a source is never deleted. An account's is corrected only by the move of older rows,
-- when an earlier claim turns up; a shop's never changes.
GRANT SELECT, INSERT, UPDATE ("kind", "source_id", "claimed_at")
  ON TABLE "marketing"."account_sources" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "marketing"."seller_sources" TO "mondapac_app";
