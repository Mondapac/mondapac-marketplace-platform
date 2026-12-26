-- Marketing plan PR 6.7: when unused points end, and who was reminded of it. Additive: `loyalty.enabled`
-- is off, so the accounts are empty or nearly so. An account without `active_at` counts from
-- `created_at`, so the running version goes on inserting and nothing is backfilled.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- AlterTable
ALTER TABLE "loyalty"."accounts" ADD COLUMN     "active_at" TIMESTAMPTZ(6),
ADD COLUMN     "ends_at" TIMESTAMPTZ(6);

-- CreateTable
CREATE TABLE "notifications"."points_end_reminders" (
    "market_id" VARCHAR(8) NOT NULL,
    "account_id" UUID NOT NULL,
    "ends_at" TIMESTAMPTZ(6) NOT NULL,
    "days" SMALLINT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "attempts" SMALLINT NOT NULL,
    "next_try_at" TIMESTAMPTZ(6) NOT NULL,
    "sent_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "points_end_reminders_pkey" PRIMARY KEY ("market_id","account_id","ends_at","days")
);

-- CreateIndex: the retention purge.
CREATE INDEX "points_end_reminders_market_id_ends_at_idx" ON "notifications"."points_end_reminders"("market_id", "ends_at");

-- Hand-written: the few accounts whose points end soon, in the order they are walked.
CREATE INDEX "accounts_ending_idx" ON "loyalty"."accounts"("market_id", "account_id") WHERE "ends_at" IS NOT NULL;

-- Hand-written: scope and value checks.
ALTER TABLE "notifications"."points_end_reminders"
  ADD CONSTRAINT "points_end_reminders_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "points_end_reminders_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "points_end_reminders_days_check" CHECK ("days" IN (7, 30)),
  ADD CONSTRAINT "points_end_reminders_attempts_check" CHECK ("attempts" > 0);

-- Grants. A reminder is inserted at the first attempt; the attempts and the sent instant are updated;
-- deleted by retention.
GRANT UPDATE ("active_at", "ends_at") ON TABLE "loyalty"."accounts" TO "mondapac_app";
GRANT SELECT, INSERT, DELETE ON TABLE "notifications"."points_end_reminders" TO "mondapac_app";
GRANT UPDATE ("attempts", "next_try_at", "sent_at") ON TABLE "notifications"."points_end_reminders" TO "mondapac_app";
