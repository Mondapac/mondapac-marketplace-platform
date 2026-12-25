-- The buyer referral reward becomes a published, versioned program, and a held referral is decided
-- by a person (marketing plan PR 3.3; R15, R16, R17).
--
-- referral_terms holds every published version: what the buyer who invites and the friend get, and
-- the limits. A referral keeps the version it was made under. The newest version says whether new
-- invites are taken and what one month may cost. Additive: the version before this one makes
-- referrals without terms, and may not reward one that has them (referrals_cost_check).
-- No referral program may go live before this one, so referrals is tiny: its CHECKs, its foreign
-- key and its index are made in place.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- Hand-written, and first because it takes the strongest lock on promotions: the foreign keys below
-- would otherwise raise a weaker one and could deadlock with a running update.
-- The referral promotion that carries the program has no budget of its own: its versions name one
-- for each month.
ALTER TABLE "promotions"."promotions"
  DROP CONSTRAINT "promotions_budget_check",
  ADD CONSTRAINT "promotions_budget_check" CHECK ("funding" = 'SELLER' OR "type" = 'REFERRAL' OR "budget_minor" IS NOT NULL);

-- AlterTable
ALTER TABLE "promotions"."referrals" ADD COLUMN     "cost_minor" BIGINT,
ADD COLUMN     "decided_by_account_id" UUID,
ADD COLUMN     "terms_id" UUID,
ADD COLUMN     "release_requested_at" TIMESTAMPTZ(6),
ADD COLUMN     "release_requested_by_account_id" UUID,
ADD COLUMN     "checked_at" TIMESTAMPTZ(6),
ADD COLUMN     "check_reasons" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "promotions"."referral_terms" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "promotion_id" UUID NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "test_mode" BOOLEAN NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "min_first_order_minor" BIGINT NOT NULL,
    "qualify_within_days" SMALLINT NOT NULL,
    "max_rewarded_per_referrer" INTEGER NOT NULL,
    "monthly_budget_minor" BIGINT NOT NULL,
    "referrer_credit_minor" BIGINT,
    "referrer_coupon_promotion_id" UUID,
    "referrer_coupon_amount_minor" BIGINT,
    "referrer_coupon_days" SMALLINT,
    "referee_credit_minor" BIGINT,
    "referee_coupon_promotion_id" UUID,
    "referee_coupon_amount_minor" BIGINT,
    "referee_coupon_days" SMALLINT,
    "published_at" TIMESTAMPTZ(6) NOT NULL,
    "published_by_account_id" UUID NOT NULL,

    CONSTRAINT "referral_terms_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "referral_terms_market_id_version_key" ON "promotions"."referral_terms"("market_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "referral_terms_market_id_promotion_id_id_key" ON "promotions"."referral_terms"("market_id", "promotion_id", "id");

-- AddForeignKey
ALTER TABLE "promotions"."referral_terms" ADD CONSTRAINT "referral_terms_market_id_promotion_id_fkey" FOREIGN KEY ("market_id", "promotion_id") REFERENCES "promotions"."promotions"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "promotions"."referral_terms" ADD CONSTRAINT "referral_terms_market_id_referrer_coupon_promotion_id_fkey" FOREIGN KEY ("market_id", "referrer_coupon_promotion_id") REFERENCES "promotions"."promotions"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "promotions"."referral_terms" ADD CONSTRAINT "referral_terms_market_id_referee_coupon_promotion_id_fkey" FOREIGN KEY ("market_id", "referee_coupon_promotion_id") REFERENCES "promotions"."promotions"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "promotions"."referrals" ADD CONSTRAINT "referrals_market_id_promotion_id_terms_id_fkey" FOREIGN KEY ("market_id", "promotion_id", "terms_id") REFERENCES "promotions"."referral_terms"("market_id", "promotion_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- Hand-written from here.
-- What the referrals rewarded in a month cost.
CREATE INDEX "referrals_month_cost_idx" ON "promotions"."referrals" ("market_id", "promotion_id", "decided_at") INCLUDE ("cost_minor") WHERE "status" = 'QUALIFIED';
-- The admin list searches by the id of the order; one column without an index in its OR would make
-- PostgreSQL read the whole table for every search.
CREATE INDEX "referrals_qualifying_order_idx" ON "promotions"."referrals" ("market_id", "qualifying_order_id") WHERE "qualifying_order_id" IS NOT NULL;
-- The filter by hold reason, also for referrals that were decided since.
CREATE INDEX "referrals_ever_held_idx" ON "promotions"."referrals" ("market_id", "held_at", "id") WHERE "held_at" IS NOT NULL;

ALTER TABLE "promotions"."referral_terms"
  ADD CONSTRAINT "referral_terms_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "referral_terms_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "referral_terms_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "referral_terms_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "referral_terms_limits_check" CHECK (
    "min_first_order_minor" >= 0 AND "qualify_within_days" BETWEEN 1 AND 365
    AND "max_rewarded_per_referrer" >= 1 AND "monthly_budget_minor" >= 1),
  ADD CONSTRAINT "referral_terms_referrer_check" CHECK (
    ("referrer_credit_minor" IS NOT NULL OR "referrer_coupon_promotion_id" IS NOT NULL)
    AND ("referrer_credit_minor" IS NULL OR "referrer_credit_minor" >= 1)
    AND ("referrer_coupon_promotion_id" IS NULL) = ("referrer_coupon_amount_minor" IS NULL)
    AND ("referrer_coupon_amount_minor" IS NULL OR "referrer_coupon_amount_minor" >= 1)
    AND ("referrer_coupon_days" IS NULL OR ("referrer_coupon_promotion_id" IS NOT NULL AND "referrer_coupon_days" BETWEEN 1 AND 365))),
  ADD CONSTRAINT "referral_terms_referee_check" CHECK (
    ("referee_credit_minor" IS NOT NULL OR "referee_coupon_promotion_id" IS NOT NULL)
    AND ("referee_credit_minor" IS NULL OR "referee_credit_minor" >= 1)
    AND ("referee_coupon_promotion_id" IS NULL) = ("referee_coupon_amount_minor" IS NULL)
    AND ("referee_coupon_amount_minor" IS NULL OR "referee_coupon_amount_minor" >= 1)
    AND ("referee_coupon_days" IS NULL OR ("referee_coupon_promotion_id" IS NOT NULL AND "referee_coupon_days" BETWEEN 1 AND 365)));

ALTER TABLE "promotions"."referrals"
  DROP CONSTRAINT "referrals_reject_reason_check",
  ADD CONSTRAINT "referrals_reject_reason_check" CHECK (
    ("status" = 'REJECTED') = ("reject_reason" IS NOT NULL)
    AND ("reject_reason" IS NULL OR "reject_reason" IN ('SAME_HOUSEHOLD', 'SAME_PAYMENT', 'CAP_REACHED', 'BUDGET_EXHAUSTED', 'OTHER_SOURCE', 'NOT_GENUINE', 'ORDER_RETURNED'))),
  DROP CONSTRAINT "referrals_hold_check",
  ADD CONSTRAINT "referrals_hold_check" CHECK (
    ("held_at" IS NOT NULL) = (cardinality("hold_reasons") > 0)
    AND ("status" <> 'HELD' OR "held_at" IS NOT NULL)
    AND ("status" NOT IN ('PENDING', 'EXPIRED') OR "held_at" IS NULL)
    AND array_position("hold_reasons", NULL) IS NULL
    AND "hold_reasons" <@ ARRAY['SAME_ADDRESS', 'SAME_PHONE', 'ADDRESS_UNKNOWN', 'PHONE_UNKNOWN', 'CARD_UNKNOWN', 'BUDGET_USED', 'REWARD_UNAVAILABLE']::TEXT[]),
  -- Only a person decides a held referral, and only a held one is decided by a person.
  ADD CONSTRAINT "referrals_decided_by_check" CHECK (
    ("decided_by_account_id" IS NOT NULL) = ("held_at" IS NOT NULL AND "decided_at" IS NOT NULL)),
  -- The wish to release a held referral, which the worker carries out, and the last look at it.
  ADD CONSTRAINT "referrals_release_request_check" CHECK (
    ("release_requested_at" IS NULL) = ("release_requested_by_account_id" IS NULL)
    AND ("release_requested_at" IS NULL OR "held_at" IS NOT NULL)),
  ADD CONSTRAINT "referrals_check_reasons_check" CHECK (
    ("checked_at" IS NULL OR "held_at" IS NOT NULL)
    AND ("checked_at" IS NOT NULL OR cardinality("check_reasons") = 0)
    AND array_position("check_reasons", NULL) IS NULL
    AND "check_reasons" <@ ARRAY['SAME_ADDRESS', 'SAME_PHONE', 'ADDRESS_UNKNOWN', 'PHONE_UNKNOWN', 'CARD_UNKNOWN', 'BUDGET_USED', 'REWARD_UNAVAILABLE', 'SAME_CARD', 'OTHER_SOURCE', 'ORDER_RETURNED', 'ORDER_ON_HOLD', 'ORDER_DISPUTED', 'CAP_REACHED', 'NOT_PAYABLE']::TEXT[]),
  ADD CONSTRAINT "referrals_cost_check" CHECK (
    ("cost_minor" IS NOT NULL) = ("status" = 'QUALIFIED' AND "terms_id" IS NOT NULL)
    AND ("cost_minor" IS NULL OR "cost_minor" >= 1));

CREATE TRIGGER "referral_terms_no_change" BEFORE UPDATE OR DELETE ON "promotions"."referral_terms"
  FOR EACH ROW EXECUTE FUNCTION "promotions"."reject_mutation"();
CREATE TRIGGER "referral_terms_no_truncate" BEFORE TRUNCATE ON "promotions"."referral_terms"
  FOR EACH STATEMENT EXECUTE FUNCTION "promotions"."reject_mutation"();

-- For every role: a waiting referral is held or decided once; while it is held only the last look at
-- it and the wish to release it change; then a person's decision ends it. Its people, its terms,
-- its window, and what it was held for and at which order never change.
CREATE OR REPLACE FUNCTION "promotions"."guard_referral_transition"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  look CONSTANT TEXT[] := ARRAY['checked_at', 'check_reasons', 'release_requested_at', 'release_requested_by_account_id'];
  decision CONSTANT TEXT[] := ARRAY['status', 'reject_reason', 'decided_at', 'decided_by_account_id', 'cost_minor'];
  hold CONSTANT TEXT[] := ARRAY['held_at', 'hold_reasons', 'qualifying_order_id', 'qualifying_seller_order_id'];
BEGIN
  IF (OLD."status" = 'PENDING' AND NEW."status" IN ('HELD', 'QUALIFIED', 'REJECTED', 'EXPIRED')
      AND (NEW."held_at" IS NULL OR NEW."status" = 'HELD')
      AND (to_jsonb(NEW) - (decision || hold)) = (to_jsonb(OLD) - (decision || hold)))
     OR (OLD."status" = 'HELD' AND NEW."status" = 'HELD'
      AND (to_jsonb(NEW) - look) = (to_jsonb(OLD) - look))
     OR (OLD."status" = 'HELD' AND NEW."status" IN ('QUALIFIED', 'REJECTED')
      AND (to_jsonb(NEW) - (decision || look)) = (to_jsonb(OLD) - (decision || look))) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'promotions.referrals: % -> % is not allowed', OLD."status", NEW."status"
    USING ERRCODE = 'restrict_violation';
END; $$;

GRANT SELECT, INSERT ON TABLE "promotions"."referral_terms" TO "mondapac_app";
GRANT UPDATE ("decided_by_account_id", "cost_minor", "release_requested_at", "release_requested_by_account_id", "checked_at", "check_reasons") ON TABLE "promotions"."referrals" TO "mondapac_app";
