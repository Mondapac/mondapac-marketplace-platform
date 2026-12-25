-- Marketing plan PR 5.3 (limits of marketing mail): the last two marketing mails of one customer,
-- all kinds together, so nobody gets more than two a week. One row per account. A mail takes its
-- slot before the send by a compare-and-set on `version`. Ids and instants only: no address, no
-- content. Retention 30 days after the last mail (a daily job deletes older rows).

-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "notifications"."marketing_mail_slots" (
    "market_id" VARCHAR(8) NOT NULL,
    "account_id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "previous_at" TIMESTAMPTZ(6),
    "latest_at" TIMESTAMPTZ(6) NOT NULL,
    "version" INTEGER NOT NULL,

    CONSTRAINT "marketing_mail_slots_pkey" PRIMARY KEY ("market_id","account_id")
);

-- CreateIndex: the retention purge.
CREATE INDEX "marketing_mail_slots_market_id_latest_at_idx" ON "notifications"."marketing_mail_slots"("market_id", "latest_at");

-- Hand-written: scope and value checks.
ALTER TABLE "notifications"."marketing_mail_slots"
  ADD CONSTRAINT "marketing_mail_slots_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "marketing_mail_slots_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "marketing_mail_slots_order_check" CHECK ("previous_at" <= "latest_at"),
  ADD CONSTRAINT "marketing_mail_slots_version_check" CHECK ("version" >= 1);

-- Grants. Only the instants and the version change.
GRANT SELECT, INSERT, DELETE ON TABLE "notifications"."marketing_mail_slots" TO "mondapac_app";
GRANT UPDATE ("previous_at", "latest_at", "version") ON TABLE "notifications"."marketing_mail_slots" TO "mondapac_app";
