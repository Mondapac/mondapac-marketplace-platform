-- How the sellers' phone notifications go (Web Push, panel sound phase 2): the requests to each push
-- service counted by quarter of an hour, and one row each time a service starts to refuse our key or
-- to not answer, open until it works again. No seller, member or device. Two new, empty tables: at
-- most four count rows a quarter of an hour and Market, deleted after 30 days; alert rows stay, a
-- handful a year. Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "notifications"."push_delivery_counts" (
    "market_id" VARCHAR(8) NOT NULL,
    "slot" TIMESTAMPTZ(6) NOT NULL,
    "service" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "sent" INTEGER NOT NULL DEFAULT 0,
    "gone" INTEGER NOT NULL DEFAULT 0,
    "refused" INTEGER NOT NULL DEFAULT 0,
    "failed" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "push_delivery_counts_pkey" PRIMARY KEY ("market_id","slot","service")
);

-- CreateTable
CREATE TABLE "notifications"."push_delivery_alerts" (
    "market_id" VARCHAR(8) NOT NULL,
    "id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "service" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "raised_at" TIMESTAMPTZ(6) NOT NULL,
    "cleared_at" TIMESTAMPTZ(6),
    "noticed_at" TIMESTAMPTZ(6),

    CONSTRAINT "push_delivery_alerts_pkey" PRIMARY KEY ("market_id","id")
);

-- Hand-written: one open alert per Market and service, so overlapping job runs raise it once.
CREATE UNIQUE INDEX "push_delivery_alerts_one_open_idx"
  ON "notifications"."push_delivery_alerts"("market_id", "service") WHERE "cleared_at" IS NULL;

ALTER TABLE "notifications"."push_delivery_counts"
  ADD CONSTRAINT "push_delivery_counts_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "push_delivery_counts_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "push_delivery_counts_service_check" CHECK ("service" IN ('google', 'apple', 'mozilla', 'microsoft')),
  ADD CONSTRAINT "push_delivery_counts_not_negative_check"
    CHECK ("sent" >= 0 AND "gone" >= 0 AND "refused" >= 0 AND "failed" >= 0);

ALTER TABLE "notifications"."push_delivery_alerts"
  ADD CONSTRAINT "push_delivery_alerts_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "push_delivery_alerts_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "push_delivery_alerts_service_check" CHECK ("service" IN ('google', 'apple', 'mozilla', 'microsoft')),
  ADD CONSTRAINT "push_delivery_alerts_reason_check" CHECK ("reason" IN ('refused', 'no-answer')),
  ADD CONSTRAINT "push_delivery_alerts_cleared_check" CHECK ("cleared_at" IS NULL OR "cleared_at" >= "raised_at"),
  ADD CONSTRAINT "push_delivery_alerts_noticed_check" CHECK ("noticed_at" IS NULL OR "noticed_at" >= "raised_at");

-- Grants (least privilege): only the four counts, the end of an alert and its notice ever change.
GRANT SELECT, INSERT, DELETE, UPDATE ("sent", "gone", "refused", "failed")
  ON TABLE "notifications"."push_delivery_counts" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("cleared_at", "noticed_at")
  ON TABLE "notifications"."push_delivery_alerts" TO "mondapac_app";
