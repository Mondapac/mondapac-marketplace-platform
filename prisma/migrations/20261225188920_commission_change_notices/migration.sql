-- Commission settings PR 2 (ADR-0077): who was told about a change of the Market's commission. Two new, empty
-- tables. `commission_payouts.market_commission_starts` holds one row for each version whose start was
-- recorded (audit and event); `notifications.commission_change_notices` one row per seller, version and
-- moment, written with the notice in the seller panel; `sent_at` closes it after the mail.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;

-- CreateIndex: the target of the foreign key below, which carries the Market. The table holds one row per
-- decision of an admin, so the short lock is no concern.
CREATE UNIQUE INDEX "market_commission_versions_market_id_id_key" ON "commission_payouts"."market_commission_versions"("market_id", "id");

-- CreateTable
CREATE TABLE "commission_payouts"."market_commission_starts" (
    "market_id" VARCHAR(8) NOT NULL,
    "version_id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "market_commission_starts_pkey" PRIMARY KEY ("market_id","version_id")
);

-- CreateTable
CREATE TABLE "notifications"."commission_change_notices" (
    "market_id" VARCHAR(8) NOT NULL,
    "version_id" UUID NOT NULL,
    "moment" VARCHAR(16) NOT NULL,
    "seller_id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "attempts" SMALLINT NOT NULL,
    "next_try_at" TIMESTAMPTZ(6) NOT NULL,
    "sent_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "commission_change_notices_pkey" PRIMARY KEY ("market_id","version_id","moment","seller_id")
);

-- CreateIndex: the retention purge.
CREATE INDEX "commission_change_notices_market_id_created_at_idx" ON "notifications"."commission_change_notices"("market_id", "created_at");

-- AddForeignKey: both tables are of commission-payouts.
ALTER TABLE "commission_payouts"."market_commission_starts"
  ADD CONSTRAINT "market_commission_starts_market_id_version_id_fkey" FOREIGN KEY ("market_id", "version_id")
    REFERENCES "commission_payouts"."market_commission_versions"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written: scope and value checks.
ALTER TABLE "commission_payouts"."market_commission_starts"
  ADD CONSTRAINT "market_commission_starts_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "market_commission_starts_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$');
ALTER TABLE "notifications"."commission_change_notices"
  ADD CONSTRAINT "commission_change_notices_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "commission_change_notices_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "commission_change_notices_moment_check" CHECK ("moment" IN ('scheduled', 'cancelled', 'started')),
  ADD CONSTRAINT "commission_change_notices_attempts_check" CHECK ("attempts" > 0);

-- Grants. A start is recorded once and stays; a notice is updated by its next attempt and deleted by
-- retention.
GRANT SELECT, INSERT ON TABLE "commission_payouts"."market_commission_starts" TO "mondapac_app";
GRANT SELECT, INSERT, DELETE ON TABLE "notifications"."commission_change_notices" TO "mondapac_app";
GRANT UPDATE ("attempts", "next_try_at", "sent_at") ON TABLE "notifications"."commission_change_notices" TO "mondapac_app";

COMMIT;
