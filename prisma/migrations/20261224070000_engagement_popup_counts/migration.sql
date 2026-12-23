-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "engagement"."popup_counts" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "popup_id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "device" VARCHAR(8) NOT NULL,
    "shown" INTEGER NOT NULL DEFAULT 0,
    "used" INTEGER NOT NULL DEFAULT 0,
    "closed" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "popup_counts_pkey" PRIMARY KEY ("market_id","popup_id","day","device")
);

-- CreateIndex
CREATE INDEX "popup_counts_market_id_day_idx" ON "engagement"."popup_counts"("market_id", "day");

-- Hand-written: scope, the two screen classes and non-negative counts. The primary key starts
-- with (market_id, popup_id, day), so the admin read of a page of popups over a range of days is
-- one primary-key range per popup; the index above serves the retention purge.
-- `used` and `closed` may exceed `shown`: a popup shown before midnight UTC can be closed after it,
-- and a report can be lost. No CHECK compares them.
-- Aggregate only: the table has no account, guest token, cookie, IP address or user agent column.
ALTER TABLE "engagement"."popup_counts"
  ADD CONSTRAINT "popup_counts_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "popup_counts_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "popup_counts_device_check" CHECK ("device" IN ('phone', 'desktop')),
  ADD CONSTRAINT "popup_counts_shown_check" CHECK ("shown" >= 0),
  ADD CONSTRAINT "popup_counts_used_check" CHECK ("used" >= 0),
  ADD CONSTRAINT "popup_counts_closed_check" CHECK ("closed" >= 0);

-- Grants. A count is inserted on its first event of the day, then only its counters and time are
-- changed (the upsert); the retention purge deletes rows past 13 months.
GRANT SELECT, INSERT, UPDATE ("shown", "used", "closed", "updated_at"), DELETE ON TABLE "engagement"."popup_counts" TO "mondapac_app";
