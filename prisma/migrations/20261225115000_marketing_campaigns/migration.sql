-- The marketing module (marketing plan PR 4.1; docs/modules/marketing/notes.md): campaigns, the
-- promotions linked to them and the confirmed dates of the occasion calendar. A new schema with
-- new empty tables only: no existing table is read, locked or changed.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "marketing";

-- CreateTable
CREATE TABLE "marketing"."campaigns" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "goal" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "occasion_key" TEXT,
    "occasion_year" SMALLINT,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3) NOT NULL,
    "budget_minor" BIGINT,
    "currency" VARCHAR(3) NOT NULL,
    "zones" TEXT[] NOT NULL,
    "status" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "created_by_account_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "marketing"."campaign_promotions" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "promotion_id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "added_at" TIMESTAMPTZ(3) NOT NULL,
    "added_by_account_id" UUID NOT NULL,

    CONSTRAINT "campaign_promotions_pkey" PRIMARY KEY ("market_id","promotion_id")
);

-- CreateTable
CREATE TABLE "marketing"."occasion_dates" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "occasion_key" TEXT NOT NULL,
    "year" SMALLINT NOT NULL,
    "starts_on" DATE NOT NULL,
    "ends_on" DATE NOT NULL,
    "confirmed_at" TIMESTAMPTZ(3) NOT NULL,
    "confirmed_by_account_id" UUID NOT NULL,

    CONSTRAINT "occasion_dates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "campaigns_market_id_starts_at_idx" ON "marketing"."campaigns"("market_id", "starts_at");

-- CreateIndex
CREATE UNIQUE INDEX "campaigns_market_id_id_key" ON "marketing"."campaigns"("market_id", "id");

-- CreateIndex
CREATE INDEX "campaign_promotions_market_id_campaign_id_idx" ON "marketing"."campaign_promotions"("market_id", "campaign_id");

-- CreateIndex
CREATE UNIQUE INDEX "occasion_dates_market_id_occasion_key_year_key" ON "marketing"."occasion_dates"("market_id", "occasion_key", "year");

-- AddForeignKey
ALTER TABLE "marketing"."campaign_promotions" ADD CONSTRAINT "campaign_promotions_market_id_campaign_id_fkey" FOREIGN KEY ("market_id", "campaign_id") REFERENCES "marketing"."campaigns"("market_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- Hand-written: scope, shape and state checks.
ALTER TABLE "marketing"."campaigns"
  ADD CONSTRAINT "campaigns_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "campaigns_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "campaigns_name_check" CHECK (char_length("name") BETWEEN 1 AND 120),
  ADD CONSTRAINT "campaigns_goal_check" CHECK ("goal" IN ('NEW_BUYERS', 'REPEAT_ORDERS', 'BIGGER_BASKET', 'NEW_SELLERS', 'CATEGORY_SALES')),
  ADD CONSTRAINT "campaigns_kind_check" CHECK ("kind" IN ('PLATFORM', 'CO_FUNDED', 'LOCAL')),
  ADD CONSTRAINT "campaigns_occasion_check" CHECK (("occasion_key" IS NULL) = ("occasion_year" IS NULL)),
  ADD CONSTRAINT "campaigns_occasion_key_check" CHECK ("occasion_key" ~ '^[a-z][a-z0-9-]{0,39}$'),
  ADD CONSTRAINT "campaigns_occasion_year_check" CHECK ("occasion_year" BETWEEN 2020 AND 2100),
  ADD CONSTRAINT "campaigns_ends_at_check" CHECK ("ends_at" > "starts_at"),
  ADD CONSTRAINT "campaigns_budget_minor_check" CHECK ("budget_minor" > 0),
  ADD CONSTRAINT "campaigns_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "campaigns_zones_check" CHECK (cardinality("zones") <= 50 AND ("kind" = 'LOCAL') = (cardinality("zones") > 0)),
  ADD CONSTRAINT "campaigns_status_check" CHECK ("status" IN ('DRAFT', 'PLANNED')),
  ADD CONSTRAINT "campaigns_version_check" CHECK ("version" >= 1);

ALTER TABLE "marketing"."campaign_promotions"
  ADD CONSTRAINT "campaign_promotions_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "campaign_promotions_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$');

ALTER TABLE "marketing"."occasion_dates"
  ADD CONSTRAINT "occasion_dates_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "occasion_dates_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "occasion_dates_occasion_key_check" CHECK ("occasion_key" ~ '^[a-z][a-z0-9-]{0,39}$'),
  ADD CONSTRAINT "occasion_dates_year_check" CHECK ("year" BETWEEN 2020 AND 2100 AND "year" = EXTRACT(YEAR FROM "starts_on")),
  ADD CONSTRAINT "occasion_dates_ends_on_check" CHECK ("ends_on" >= "starts_on");

-- Grants: what a campaign is (its Market, currency, creator and creation time) never changes; a
-- link is added or removed, never changed; confirmed dates are corrected, never removed.
GRANT USAGE ON SCHEMA "marketing" TO "mondapac_app";
GRANT SELECT, INSERT, DELETE,
  UPDATE ("name", "goal", "kind", "occasion_key", "occasion_year", "starts_at", "ends_at",
          "budget_minor", "zones", "status", "version", "updated_at")
  ON TABLE "marketing"."campaigns" TO "mondapac_app";
GRANT SELECT, INSERT, DELETE ON TABLE "marketing"."campaign_promotions" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("starts_on", "ends_on", "confirmed_at", "confirmed_by_account_id")
  ON TABLE "marketing"."occasion_dates" TO "mondapac_app";
