-- Marketing plan PR 6.7: when unused points end, and who was reminded of it. Additive: `loyalty.enabled`
-- is off, so the accounts are empty or nearly so. An account without `active_at` counts from
-- `created_at`, so the running version goes on inserting and nothing is backfilled.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- Hand-written: in the order every unit takes them.
LOCK TABLE "loyalty"."accounts" IN ACCESS EXCLUSIVE MODE;
LOCK TABLE "loyalty"."point_entries" IN ACCESS EXCLUSIVE MODE;

-- AlterTable
ALTER TABLE "loyalty"."accounts" ADD COLUMN     "active_at" TIMESTAMPTZ(6),
ADD COLUMN     "ended_at" TIMESTAMPTZ(6),
ADD COLUMN     "ended_points" BIGINT NOT NULL DEFAULT 0,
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
CREATE INDEX "accounts_ending_idx" ON "loyalty"."accounts"("market_id", "account_id") WHERE "ends_at" IS NOT NULL AND "closed_at" IS NULL;

-- Hand-written: scope and value checks. An EXPIRY may also give back, when a purchase is refunded whose
-- points ended before.
ALTER TABLE "loyalty"."accounts"
  ADD CONSTRAINT "accounts_ended_points_check" CHECK (
    "ended_points" >= 0 AND ("ended_points" = 0 OR "ended_at" IS NOT NULL));
ALTER TABLE "loyalty"."point_entries"
  DROP CONSTRAINT "point_entries_kind_check",
  ADD CONSTRAINT "point_entries_kind_check" CHECK (
    ("kind" = 'PENDING' AND "pending_delta" > 0 AND "available_delta" = 0)
    OR ("kind" = 'FINAL' AND "pending_delta" < 0 AND "available_delta" = - "pending_delta")
    OR ("kind" = 'REVERSAL' AND "pending_delta" <= 0 AND "available_delta" <= 0
        AND ("pending_delta" = 0) <> ("available_delta" = 0))
    OR ("kind" = 'EXPIRY' AND "pending_delta" <= 0 AND "available_delta" <= 0
        AND "pending_delta" + "available_delta" < 0)
    OR ("kind" = 'EXPIRY' AND "pending_delta" = 0 AND "available_delta" > 0)
    OR ("kind" IN ('SPEND', 'CORRECTION') AND "pending_delta" = 0 AND "available_delta" <> 0));
ALTER TABLE "notifications"."points_end_reminders"
  ADD CONSTRAINT "points_end_reminders_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "points_end_reminders_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "points_end_reminders_days_check" CHECK ("days" IN (7, 30)),
  ADD CONSTRAINT "points_end_reminders_attempts_check" CHECK ("attempts" > 0);

-- Grants. A reminder is inserted at the first attempt; the attempts and the sent instant are updated;
-- deleted by retention.
GRANT UPDATE ("active_at", "ended_at", "ended_points", "ends_at") ON TABLE "loyalty"."accounts" TO "mondapac_app";
GRANT SELECT, INSERT, DELETE ON TABLE "notifications"."points_end_reminders" TO "mondapac_app";
GRANT UPDATE ("attempts", "next_try_at", "sent_at") ON TABLE "notifications"."points_end_reminders" TO "mondapac_app";
