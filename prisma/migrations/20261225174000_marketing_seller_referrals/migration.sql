-- Marketing plan PR 3.5: a shop invites another shop. The published terms of the program, the invite
-- links, and one referral per new shop. Additive: the running version neither reads nor writes these
-- tables, and nothing uses them while the Market config `marketing.sellerReferral` is off.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "marketing"."seller_referral_terms" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "id" UUID NOT NULL,
    "open" BOOLEAN NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "goal_minor" BIGINT NOT NULL,
    "goal_days" INTEGER NOT NULL,
    "yearly_limit" INTEGER NOT NULL,
    "referrer_rate_bps" INTEGER,
    "referrer_rate_months" INTEGER,
    "referrer_rate_cap_minor" BIGINT,
    "referrer_amount_minor" BIGINT,
    "referrer_amount_months" INTEGER,
    "shop_rate_bps" INTEGER,
    "shop_rate_months" INTEGER,
    "shop_rate_cap_minor" BIGINT,
    "shop_amount_minor" BIGINT,
    "shop_amount_months" INTEGER,
    "shop_rate_start" TEXT NOT NULL,
    "published_at" TIMESTAMPTZ(6) NOT NULL,
    "published_by_account_id" UUID NOT NULL,

    CONSTRAINT "seller_referral_terms_pkey" PRIMARY KEY ("market_id","version")
);

-- CreateTable
CREATE TABLE "marketing"."seller_referral_links" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "code" VARCHAR(12) NOT NULL,
    "created_by_account_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "revoked_at" TIMESTAMPTZ(6),

    CONSTRAINT "seller_referral_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "marketing"."seller_referrals" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "referring_seller_id" UUID NOT NULL,
    "link_id" UUID NOT NULL,
    "terms_version" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "joined_at" TIMESTAMPTZ(6) NOT NULL,
    "approved_at" TIMESTAMPTZ(6),
    "goal_ends_at" TIMESTAMPTZ(6),
    "counted_minor" BIGINT NOT NULL DEFAULT 0,
    "counted_at" TIMESTAMPTZ(6),
    "goal_reached_at" TIMESTAMPTZ(6),
    "hold_reasons" TEXT[] NOT NULL,
    "reject_reason" TEXT,
    "referrer_reward_year" INTEGER,
    "referrer_reward_slot" INTEGER,
    "decided_at" TIMESTAMPTZ(6),
    "decided_by_account_id" UUID,
    "version" INTEGER NOT NULL,

    CONSTRAINT "seller_referrals_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "seller_referral_terms_market_id_id_key" ON "marketing"."seller_referral_terms"("market_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "seller_referral_links_market_id_code_key" ON "marketing"."seller_referral_links"("market_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "seller_referral_links_market_id_id_seller_id_key" ON "marketing"."seller_referral_links"("market_id", "id", "seller_id");

-- CreateIndex
CREATE INDEX "seller_referrals_market_id_referring_seller_id_joined_at_id_idx" ON "marketing"."seller_referrals"("market_id", "referring_seller_id", "joined_at", "id");

-- CreateIndex
CREATE UNIQUE INDEX "seller_referrals_market_id_seller_id_key" ON "marketing"."seller_referrals"("market_id", "seller_id");

-- CreateIndex
CREATE UNIQUE INDEX "seller_referrals_reward_slot_key" ON "marketing"."seller_referrals"("market_id", "referring_seller_id", "referrer_reward_year", "referrer_reward_slot");

-- AddForeignKey
ALTER TABLE "marketing"."seller_referrals" ADD CONSTRAINT "seller_referrals_market_id_terms_version_fkey" FOREIGN KEY ("market_id", "terms_version") REFERENCES "marketing"."seller_referral_terms"("market_id", "version") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "marketing"."seller_referrals" ADD CONSTRAINT "seller_referrals_market_id_link_id_referring_seller_id_fkey" FOREIGN KEY ("market_id", "link_id", "referring_seller_id") REFERENCES "marketing"."seller_referral_links"("market_id", "id", "seller_id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- Hand-written: one live link per shop.
CREATE UNIQUE INDEX "seller_referral_links_one_live_per_seller_key"
  ON "marketing"."seller_referral_links" ("market_id", "seller_id") WHERE "revoked_at" IS NULL;

-- Hand-written: the referrals the hourly check walks, by id.
CREATE INDEX "seller_referrals_open_idx"
  ON "marketing"."seller_referrals" ("market_id", "id") WHERE "status" IN ('JOINED', 'RUNNING', 'HELD');

-- Hand-written: scope, shape and state checks. An amount is money in minor units.
ALTER TABLE "marketing"."seller_referral_terms"
  ADD CONSTRAINT "seller_referral_terms_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "seller_referral_terms_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "seller_referral_terms_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "seller_referral_terms_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "seller_referral_terms_goal_check" CHECK ("goal_minor" >= 1 AND "goal_days" BETWEEN 7 AND 365),
  ADD CONSTRAINT "seller_referral_terms_yearly_limit_check" CHECK ("yearly_limit" BETWEEN 1 AND 100),
  ADD CONSTRAINT "seller_referral_terms_referrer_rate_check" CHECK (
    ("referrer_rate_bps" IS NULL) = ("referrer_rate_months" IS NULL)
    AND ("referrer_rate_cap_minor" IS NULL OR "referrer_rate_bps" IS NOT NULL)
    AND ("referrer_rate_bps" IS NULL OR "referrer_rate_bps" BETWEEN 0 AND 10000)
    AND ("referrer_rate_months" IS NULL OR "referrer_rate_months" BETWEEN 1 AND 24)
    AND ("referrer_rate_cap_minor" IS NULL OR "referrer_rate_cap_minor" >= 1)),
  ADD CONSTRAINT "seller_referral_terms_referrer_amount_check" CHECK (
    ("referrer_amount_minor" IS NULL) = ("referrer_amount_months" IS NULL)
    AND ("referrer_amount_minor" IS NULL OR "referrer_amount_minor" >= 1)
    AND ("referrer_amount_months" IS NULL OR "referrer_amount_months" BETWEEN 1 AND 24)),
  ADD CONSTRAINT "seller_referral_terms_shop_rate_check" CHECK (
    ("shop_rate_bps" IS NULL) = ("shop_rate_months" IS NULL)
    AND ("shop_rate_cap_minor" IS NULL OR "shop_rate_bps" IS NOT NULL)
    AND ("shop_rate_bps" IS NULL OR "shop_rate_bps" BETWEEN 0 AND 10000)
    AND ("shop_rate_months" IS NULL OR "shop_rate_months" BETWEEN 1 AND 24)
    AND ("shop_rate_cap_minor" IS NULL OR "shop_rate_cap_minor" >= 1)),
  ADD CONSTRAINT "seller_referral_terms_shop_amount_check" CHECK (
    ("shop_amount_minor" IS NULL) = ("shop_amount_months" IS NULL)
    AND ("shop_amount_minor" IS NULL OR "shop_amount_minor" >= 1)
    AND ("shop_amount_months" IS NULL OR "shop_amount_months" BETWEEN 1 AND 24)),
  ADD CONSTRAINT "seller_referral_terms_shop_rate_start_check" CHECK (
    "shop_rate_start" = 'GOAL' OR ("shop_rate_start" = 'APPROVAL' AND "shop_rate_bps" IS NOT NULL));

ALTER TABLE "marketing"."seller_referral_links"
  ADD CONSTRAINT "seller_referral_links_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "seller_referral_links_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "seller_referral_links_code_check" CHECK ("code" ~ '^[0-9A-HJKMNP-TV-Z]{12}$'),
  ADD CONSTRAINT "seller_referral_links_revoked_at_check" CHECK ("revoked_at" IS NULL OR "revoked_at" >= "created_at");

ALTER TABLE "marketing"."seller_referrals"
  ADD CONSTRAINT "seller_referrals_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "seller_referrals_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "seller_referrals_not_self_check" CHECK ("seller_id" <> "referring_seller_id"),
  ADD CONSTRAINT "seller_referrals_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "seller_referrals_status_check" CHECK ("status" IN ('JOINED', 'RUNNING', 'HELD', 'REACHED', 'EXPIRED', 'REJECTED')),
  -- The time to reach the goal starts with the approval.
  ADD CONSTRAINT "seller_referrals_approved_check" CHECK (
    ("approved_at" IS NULL) = ("goal_ends_at" IS NULL)
    AND ("goal_ends_at" IS NULL OR "goal_ends_at" > "approved_at")
    AND ("status" <> 'JOINED' OR "approved_at" IS NULL)
    AND ("status" NOT IN ('RUNNING', 'HELD', 'REACHED') OR "approved_at" IS NOT NULL)),
  ADD CONSTRAINT "seller_referrals_counted_check" CHECK (
    "counted_minor" >= 0 AND ("counted_minor" = 0 OR "counted_at" IS NOT NULL)),
  ADD CONSTRAINT "seller_referrals_goal_reached_check" CHECK (
    ("status" NOT IN ('HELD', 'REACHED') OR "goal_reached_at" IS NOT NULL)
    AND ("status" NOT IN ('JOINED', 'RUNNING', 'EXPIRED') OR "goal_reached_at" IS NULL)),
  ADD CONSTRAINT "seller_referrals_hold_reasons_check" CHECK (
    "hold_reasons" <@ ARRAY['BUSINESS_UNKNOWN', 'BANK_ACCOUNT_UNKNOWN', 'SHOP_NOT_SELLING', 'REFERRER_NOT_SELLING']::TEXT[]
    AND ("status" <> 'HELD' OR cardinality("hold_reasons") >= 1)
    AND ("goal_reached_at" IS NOT NULL OR cardinality("hold_reasons") = 0)),
  ADD CONSTRAINT "seller_referrals_reject_reason_check" CHECK (
    ("status" = 'REJECTED') = ("reject_reason" IS NOT NULL)
    AND ("reject_reason" IS NULL OR "reject_reason" IN ('SAME_BUSINESS', 'SAME_BANK_ACCOUNT', 'SAME_OWNER', 'FRAUD', 'OTHER_SOURCE', 'OTHER'))),
  ADD CONSTRAINT "seller_referrals_referrer_reward_check" CHECK (
    ("referrer_reward_year" IS NULL) = ("referrer_reward_slot" IS NULL)
    AND ("referrer_reward_slot" IS NULL OR ("status" = 'REACHED' AND "referrer_reward_slot" BETWEEN 1 AND 100 AND "referrer_reward_year" BETWEEN 2026 AND 9999))),
  ADD CONSTRAINT "seller_referrals_decided_check" CHECK (
    ("status" IN ('REACHED', 'EXPIRED', 'REJECTED')) = ("decided_at" IS NOT NULL)
    AND ("decided_by_account_id" IS NULL OR "decided_at" IS NOT NULL));

-- Grants: published terms never change; a link is only revoked; who brought whom, through which link
-- and under which terms is written once.
GRANT SELECT, INSERT ON TABLE "marketing"."seller_referral_terms" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("revoked_at") ON TABLE "marketing"."seller_referral_links" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("status", "approved_at", "goal_ends_at", "counted_minor", "counted_at",
    "goal_reached_at", "hold_reasons", "reject_reason", "referrer_reward_year", "referrer_reward_slot",
    "decided_at", "decided_by_account_id", "version")
  ON TABLE "marketing"."seller_referrals" TO "mondapac_app";
