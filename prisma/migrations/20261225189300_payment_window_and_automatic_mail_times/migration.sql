-- Two values that were only in the code become admin settings (john, 26 Dec 2026): how long a card
-- order waits for its payment, and when each automatic marketing email goes out. One row per
-- change, never edited or deleted: the highest version of a Market (and message) is in force, and
-- no row means the value of the code. Two new tables only: nothing existing is touched.

-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "ordering"."payment_window_versions" (
    "market_id" VARCHAR(8) NOT NULL,
    "version" INTEGER NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "minutes" INTEGER NOT NULL,
    "reason" VARCHAR(300) NOT NULL,
    "changed_at" TIMESTAMPTZ(6) NOT NULL,
    "changed_by_account_id" UUID NOT NULL,

    CONSTRAINT "payment_window_versions_pkey" PRIMARY KEY ("market_id","version")
);

-- CreateTable
CREATE TABLE "notifications"."automatic_mail_times" (
    "market_id" VARCHAR(8) NOT NULL,
    "message" VARCHAR(32) NOT NULL,
    "version" INTEGER NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "start_hours" INTEGER NOT NULL,
    "stop_hours" INTEGER,
    "not_before" TIMESTAMPTZ(6),
    "reason" VARCHAR(300) NOT NULL,
    "changed_at" TIMESTAMPTZ(6) NOT NULL,
    "changed_by_account_id" UUID NOT NULL,

    CONSTRAINT "automatic_mail_times_pkey" PRIMARY KEY ("market_id","message","version")
);

-- Hand-written: scope and value checks.
ALTER TABLE "ordering"."payment_window_versions"
  ADD CONSTRAINT "payment_window_versions_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "payment_window_versions_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "payment_window_versions_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "payment_window_versions_minutes_check" CHECK ("minutes" BETWEEN 10 AND 60),
  ADD CONSTRAINT "payment_window_versions_reason_check" CHECK (char_length("reason") BETWEEN 10 AND 300);

-- `start_hours`: after the agreement (welcome), before the coupon ends (coupon-ending), after the
-- last order (win-back, whole days). `stop_hours`: only a coupon has one, a day or more nearer its end.
ALTER TABLE "notifications"."automatic_mail_times"
  ADD CONSTRAINT "automatic_mail_times_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "automatic_mail_times_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "automatic_mail_times_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "automatic_mail_times_reason_check" CHECK (char_length("reason") BETWEEN 10 AND 300),
  ADD CONSTRAINT "automatic_mail_times_hours_check" CHECK (
    CASE "message"
      WHEN 'welcome' THEN "start_hours" BETWEEN 1 AND 72 AND "stop_hours" IS NULL
      WHEN 'coupon-ending' THEN "start_hours" <= 168 AND "stop_hours" IS NOT NULL
        AND "stop_hours" >= 6 AND "start_hours" - "stop_hours" >= 24
      WHEN 'win-back' THEN "start_hours" BETWEEN 720 AND 4320 AND "start_hours" % 24 = 0
        AND "stop_hours" IS NULL
      ELSE false
    END);

-- Grants: insert-only, like notifications.support_contacts; the reasons are part of the evidence.
GRANT SELECT, INSERT ON TABLE "ordering"."payment_window_versions" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "notifications"."automatic_mail_times" TO "mondapac_app";
