-- Slider design v5, section 9, PR 4.2: what the hourly health check of a slider keeps. A slider's
-- warnings themselves are worked out on every read (the published version, the switches and the
-- link owners' answers); this row only remembers which of them already rang the admin panel's bell,
-- so each rings once, and counts the alerts, which number the slider's alert events.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "storefront"."slider_health" (
    "market_id" VARCHAR(8) NOT NULL,
    "slider_id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "rung_keys" TEXT[] NOT NULL,
    "alert_count" INTEGER NOT NULL,
    "checked_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "slider_health_pkey" PRIMARY KEY ("market_id","slider_id")
);

-- Hand-written checks: the key formats of the slider tables, a bounded key list (30 slides, two
-- kinds each, and the slider's own), short keys and a count that only grows from zero.
ALTER TABLE "storefront"."slider_health"
  ADD CONSTRAINT "slider_health_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "slider_health_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "slider_health_rung_keys_check" CHECK (cardinality("rung_keys") <= 61),
  ADD CONSTRAINT "slider_health_alert_count_check" CHECK ("alert_count" >= 0);

-- AddForeignKey: the health of a slider of the same Market.
ALTER TABLE "storefront"."slider_health"
  ADD CONSTRAINT "slider_health_market_id_slider_id_fkey"
  FOREIGN KEY ("market_id", "slider_id")
  REFERENCES "storefront"."sliders" ("market_id", "id")
  ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Grants: written by the check (under the slider's lock), never removed by the application.
GRANT SELECT, INSERT ON TABLE "storefront"."slider_health" TO "mondapac_app";
GRANT UPDATE ("rung_keys", "alert_count", "checked_at") ON TABLE "storefront"."slider_health" TO "mondapac_app";
