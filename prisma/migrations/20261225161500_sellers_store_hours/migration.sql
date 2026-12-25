-- Opening hours and special days of a store (ADR-0064; seller panel upgrade PR 1.1). A store without
-- a row follows the Market's hours, so nothing is backfilled and nothing changes on day one. Nothing
-- reads these tables for an order until ordering's Market switch exists (PR 1.2).
-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "sellers"."store_hours" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "hours_version" INTEGER NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by_account_id" UUID NOT NULL,

    CONSTRAINT "store_hours_pkey" PRIMARY KEY ("market_id","seller_id")
);

-- CreateTable
CREATE TABLE "sellers"."store_hours_periods" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "start_day" SMALLINT NOT NULL,
    "start_minute" SMALLINT NOT NULL,
    "length_minutes" SMALLINT NOT NULL,

    CONSTRAINT "store_hours_periods_pkey" PRIMARY KEY ("market_id","seller_id","start_day","start_minute")
);

-- CreateTable
CREATE TABLE "sellers"."store_special_days" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "local_date" DATE NOT NULL,
    "closed" BOOLEAN NOT NULL,
    "label" TEXT,

    CONSTRAINT "store_special_days_pkey" PRIMARY KEY ("market_id","seller_id","local_date")
);

-- CreateTable
CREATE TABLE "sellers"."store_special_day_periods" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "local_date" DATE NOT NULL,
    "start_minute" SMALLINT NOT NULL,
    "length_minutes" SMALLINT NOT NULL,

    CONSTRAINT "store_special_day_periods_pkey" PRIMARY KEY ("market_id","seller_id","local_date","start_minute")
);

-- AddForeignKey
ALTER TABLE "sellers"."store_hours" ADD CONSTRAINT "store_hours_market_id_seller_id_fkey" FOREIGN KEY ("market_id", "seller_id") REFERENCES "sellers"."seller_files"("market_id", "seller_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sellers"."store_hours_periods" ADD CONSTRAINT "store_hours_periods_market_id_seller_id_fkey" FOREIGN KEY ("market_id", "seller_id") REFERENCES "sellers"."store_hours"("market_id", "seller_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sellers"."store_special_days" ADD CONSTRAINT "store_special_days_market_id_seller_id_fkey" FOREIGN KEY ("market_id", "seller_id") REFERENCES "sellers"."store_hours"("market_id", "seller_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sellers"."store_special_day_periods" ADD CONSTRAINT "store_special_day_periods_market_id_seller_id_local_date_fkey" FOREIGN KEY ("market_id", "seller_id", "local_date") REFERENCES "sellers"."store_special_days"("market_id", "seller_id", "local_date") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written: CHECKs. Overlap spans rows, so the save refuses it under the store's row lock.
ALTER TABLE "sellers"."store_hours"
  ADD CONSTRAINT "store_hours_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "store_hours_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "store_hours_version_check" CHECK ("hours_version" >= 0 AND "version" >= "hours_version");
ALTER TABLE "sellers"."store_hours_periods"
  ADD CONSTRAINT "store_hours_periods_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "store_hours_periods_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "store_hours_periods_start_day_check" CHECK ("start_day" BETWEEN 1 AND 7),
  ADD CONSTRAINT "store_hours_periods_start_minute_check" CHECK ("start_minute" BETWEEN 0 AND 1439),
  ADD CONSTRAINT "store_hours_periods_length_minutes_check" CHECK ("length_minutes" BETWEEN 1 AND 1440);
ALTER TABLE "sellers"."store_special_days"
  ADD CONSTRAINT "store_special_days_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "store_special_days_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "store_special_days_label_check" CHECK (char_length("label") BETWEEN 1 AND 60);
ALTER TABLE "sellers"."store_special_day_periods"
  ADD CONSTRAINT "store_special_day_periods_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "store_special_day_periods_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "store_special_day_periods_start_minute_check" CHECK ("start_minute" BETWEEN 0 AND 1439),
  ADD CONSTRAINT "store_special_day_periods_length_minutes_check" CHECK ("length_minutes" BETWEEN 1 AND 1440);

-- Grants (least privilege). The store's row is never deleted; a save replaces the hours under it, so
-- the other three tables take INSERT and DELETE and no UPDATE.
GRANT SELECT, INSERT, UPDATE ("version", "hours_version", "updated_at", "updated_by_account_id")
  ON TABLE "sellers"."store_hours" TO "mondapac_app";
GRANT SELECT, INSERT, DELETE ON TABLE "sellers"."store_hours_periods" TO "mondapac_app";
GRANT SELECT, INSERT, DELETE ON TABLE "sellers"."store_special_days" TO "mondapac_app";
GRANT SELECT, INSERT, DELETE ON TABLE "sellers"."store_special_day_periods" TO "mondapac_app";
