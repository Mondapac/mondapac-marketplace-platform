-- Marketing plan PR 3.6: commission rewards. A shop that brought another shop, or was brought, pays
-- less commission: a lower rate for a time, or an amount off. The ledger's commission row keeps what
-- is really taken and, in the new column, the part a reward took off. Additive: the running version
-- neither reads nor writes any of this, and nothing grants a reward yet. The new CHECK on the ledger
-- is NOT VALID here and validated by 20261225178050.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- AlterTable
ALTER TABLE "commission_payouts"."ledger_entries" ADD COLUMN "reward_amount" BIGINT;

-- CreateTable
CREATE TABLE "commission_payouts"."commission_reward_sources" (
    "market_id" VARCHAR(8) NOT NULL,
    "source_kind" TEXT NOT NULL,
    "source_id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "closed_at" TIMESTAMPTZ(6),
    "close_reason" TEXT,
    "version" INTEGER NOT NULL,

    CONSTRAINT "commission_reward_sources_pkey" PRIMARY KEY ("market_id","source_kind","source_id")
);

-- CreateTable
CREATE TABLE "commission_payouts"."commission_rewards" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "source_kind" TEXT NOT NULL,
    "source_id" UUID NOT NULL,
    "source_part" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "rate_bps" INTEGER,
    "cap_minor" BIGINT,
    "currency" VARCHAR(3) NOT NULL,
    "starts_at" TIMESTAMPTZ(6) NOT NULL,
    "ends_at" TIMESTAMPTZ(6) NOT NULL,
    "taken_minor" BIGINT NOT NULL DEFAULT 0,
    "granted_at" TIMESTAMPTZ(6) NOT NULL,
    "cancelled_at" TIMESTAMPTZ(6),

    CONSTRAINT "commission_rewards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "commission_payouts"."commission_reward_holds" (
    "market_id" VARCHAR(8) NOT NULL,
    "seller_order_id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "status" TEXT NOT NULL,
    "held_at" TIMESTAMPTZ(6) NOT NULL,
    "settled_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL,

    CONSTRAINT "commission_reward_holds_pkey" PRIMARY KEY ("market_id","seller_order_id")
);

-- CreateTable
CREATE TABLE "commission_payouts"."commission_reward_entries" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "reward_id" UUID NOT NULL,
    "seller_id" UUID NOT NULL,
    "seller_order_id" UUID NOT NULL,
    "order_line_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "amount" BIGINT NOT NULL,
    "position" INTEGER NOT NULL,
    "refund_id" UUID,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "commission_reward_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "commission_rewards_source_part_key" ON "commission_payouts"."commission_rewards"("market_id", "source_kind", "source_id", "source_part");

-- CreateIndex
CREATE UNIQUE INDEX "commission_rewards_market_id_id_seller_id_key" ON "commission_payouts"."commission_rewards"("market_id", "id", "seller_id");

-- CreateIndex
CREATE INDEX "commission_reward_holds_market_id_order_id_idx" ON "commission_payouts"."commission_reward_holds"("market_id", "order_id");

-- CreateIndex
CREATE INDEX "commission_reward_entries_market_id_reward_id_idx" ON "commission_payouts"."commission_reward_entries"("market_id", "reward_id");

-- CreateIndex
CREATE UNIQUE INDEX "commission_reward_entries_fact_key" ON "commission_payouts"."commission_reward_entries"("market_id", "seller_order_id", "order_line_id", "reward_id", "kind", "refund_id")
  NULLS NOT DISTINCT;

-- AddForeignKey
ALTER TABLE "commission_payouts"."commission_rewards" ADD CONSTRAINT "commission_rewards_market_id_source_kind_source_id_fkey" FOREIGN KEY ("market_id", "source_kind", "source_id") REFERENCES "commission_payouts"."commission_reward_sources"("market_id", "source_kind", "source_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "commission_payouts"."commission_reward_entries" ADD CONSTRAINT "commission_reward_entries_market_id_reward_id_seller_id_fkey" FOREIGN KEY ("market_id", "reward_id", "seller_id") REFERENCES "commission_payouts"."commission_rewards"("market_id", "id", "seller_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "commission_payouts"."commission_reward_entries" ADD CONSTRAINT "commission_reward_entries_market_id_seller_order_id_fkey" FOREIGN KEY ("market_id", "seller_order_id") REFERENCES "commission_payouts"."commission_reward_holds"("market_id", "seller_order_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written: the holds of orders not settled yet, which the sweep walks by order.
CREATE INDEX "commission_reward_holds_open_idx"
  ON "commission_payouts"."commission_reward_holds" ("market_id", "order_id", "held_at") WHERE "status" = 'HELD';

-- Hand-written: what checkout reads of a seller.
CREATE INDEX "commission_rewards_live_idx"
  ON "commission_payouts"."commission_rewards" ("market_id", "seller_id", "ends_at") WHERE "cancelled_at" IS NULL;

-- Hand-written: only a commission or its reversal carries a reward; a commission without one is null,
-- and what is taken, what the exclusive customer saved and the reward are never more than the base.
ALTER TABLE "commission_payouts"."ledger_entries"
  ADD CONSTRAINT "ledger_entries_reward_check" CHECK (
    "reward_amount" IS NULL
    OR ("kind" = 'commission' AND "reward_amount" > 0
      AND "amount" + "reward_amount" + COALESCE("saved_amount", 0) <= "base_amount")
    OR ("kind" = 'refund-commission' AND "reward_amount" >= 0)) NOT VALID;

ALTER TABLE "commission_payouts"."commission_reward_sources"
  ADD CONSTRAINT "commission_reward_sources_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "commission_reward_sources_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "commission_reward_sources_kind_check" CHECK ("source_kind" IN ('SELLER_REFERRAL')),
  ADD CONSTRAINT "commission_reward_sources_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "commission_reward_sources_closed_check" CHECK (
    ("closed_at" IS NULL) = ("close_reason" IS NULL)
    AND ("close_reason" IS NULL
      OR "close_reason" IN ('SAME_BUSINESS', 'SAME_BANK_ACCOUNT', 'SAME_OWNER', 'FRAUD', 'OTHER_SOURCE', 'OTHER')));

ALTER TABLE "commission_payouts"."commission_rewards"
  ADD CONSTRAINT "commission_rewards_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "commission_rewards_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "commission_rewards_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "commission_rewards_kind_check" CHECK (
    ("kind" = 'RATE' AND "source_part" IN ('REFERRER_RATE', 'SHOP_RATE')
      AND "rate_bps" IS NOT NULL AND "rate_bps" BETWEEN 0 AND 3000)
    OR ("kind" = 'AMOUNT' AND "source_part" IN ('REFERRER_AMOUNT', 'SHOP_AMOUNT')
      AND "rate_bps" IS NULL AND "cap_minor" IS NOT NULL)),
  ADD CONSTRAINT "commission_rewards_taken_check" CHECK (
    "taken_minor" >= 0 AND ("cap_minor" IS NULL OR ("cap_minor" >= 1 AND "taken_minor" <= "cap_minor"))),
  ADD CONSTRAINT "commission_rewards_time_check" CHECK ("ends_at" > "starts_at"),
  -- The lower rates of a shop come one after the other.
  ADD CONSTRAINT "commission_rewards_rate_period_excl" EXCLUDE USING gist (
    "market_id" WITH =, "seller_id" WITH =,
    tstzrange("starts_at", "ends_at", '[)') WITH &&)
    WHERE ("kind" = 'RATE' AND "cancelled_at" IS NULL);

ALTER TABLE "commission_payouts"."commission_reward_holds"
  ADD CONSTRAINT "commission_reward_holds_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "commission_reward_holds_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "commission_reward_holds_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "commission_reward_holds_status_check" CHECK (
    "status" IN ('HELD', 'USED', 'RELEASED') AND ("status" = 'HELD') = ("settled_at" IS NULL));

ALTER TABLE "commission_payouts"."commission_reward_entries"
  ADD CONSTRAINT "commission_reward_entries_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "commission_reward_entries_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "commission_reward_entries_kind_check" CHECK (
    "kind" IN ('HOLD', 'RELEASE', 'RETURN') AND ("kind" = 'RETURN') = ("refund_id" IS NOT NULL)),
  ADD CONSTRAINT "commission_reward_entries_amount_check" CHECK ("amount" > 0),
  ADD CONSTRAINT "commission_reward_entries_position_check" CHECK ("position" >= 0);

-- Hand-written: a movement is only ever inserted.
CREATE TRIGGER "commission_reward_entries_no_update" BEFORE UPDATE ON "commission_payouts"."commission_reward_entries"
  FOR EACH ROW EXECUTE FUNCTION "commission_payouts"."reject_mutation"();
CREATE TRIGGER "commission_reward_entries_no_delete" BEFORE DELETE ON "commission_payouts"."commission_reward_entries"
  FOR EACH ROW EXECUTE FUNCTION "commission_payouts"."reject_mutation"();
CREATE TRIGGER "commission_reward_entries_no_truncate" BEFORE TRUNCATE ON "commission_payouts"."commission_reward_entries"
  FOR EACH STATEMENT EXECUTE FUNCTION "commission_payouts"."reject_mutation"();

-- Hand-written: what is over is over. A closed source, a cancelled reward and a settled hold never
-- come back, and none of these rows is removed.
CREATE FUNCTION "commission_payouts"."commission_rewards_guard_update"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME = 'commission_reward_sources' THEN
    IF OLD."closed_at" IS NOT NULL
       AND (NEW."closed_at" IS DISTINCT FROM OLD."closed_at" OR NEW."close_reason" IS DISTINCT FROM OLD."close_reason") THEN
      RAISE EXCEPTION 'commission_payouts.commission_reward_sources: a closed source stays closed' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF TG_TABLE_NAME = 'commission_rewards' THEN
    IF OLD."cancelled_at" IS NOT NULL AND NEW."cancelled_at" IS DISTINCT FROM OLD."cancelled_at" THEN
      RAISE EXCEPTION 'commission_payouts.commission_rewards: a cancelled reward stays cancelled' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF OLD."status" <> 'HELD'
        AND (NEW."status" IS DISTINCT FROM OLD."status" OR NEW."settled_at" IS DISTINCT FROM OLD."settled_at") THEN
    RAISE EXCEPTION 'commission_payouts.commission_reward_holds: a settled hold never changes' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END; $$;

CREATE TRIGGER "commission_reward_sources_guard_update" BEFORE UPDATE ON "commission_payouts"."commission_reward_sources"
  FOR EACH ROW EXECUTE FUNCTION "commission_payouts"."commission_rewards_guard_update"();
CREATE TRIGGER "commission_rewards_guard_update" BEFORE UPDATE ON "commission_payouts"."commission_rewards"
  FOR EACH ROW EXECUTE FUNCTION "commission_payouts"."commission_rewards_guard_update"();
CREATE TRIGGER "commission_reward_holds_guard_update" BEFORE UPDATE ON "commission_payouts"."commission_reward_holds"
  FOR EACH ROW EXECUTE FUNCTION "commission_payouts"."commission_rewards_guard_update"();

-- Grants: who got what, why, how much and until when is written once.
GRANT SELECT, INSERT, UPDATE ("closed_at", "close_reason", "version")
  ON TABLE "commission_payouts"."commission_reward_sources" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("taken_minor", "cancelled_at")
  ON TABLE "commission_payouts"."commission_rewards" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("status", "settled_at", "version")
  ON TABLE "commission_payouts"."commission_reward_holds" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "commission_payouts"."commission_reward_entries" TO "mondapac_app";
