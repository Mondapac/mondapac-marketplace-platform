-- Marketing plan PR 5.4 (automatic emails to customers): one row per email and moment, taken before
-- the send so it goes out at most once, and the switch of each email. Ids, codes and instants only:
-- no address, no content. Retention of the emails: 30 days (the job deletes older rows).

-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "notifications"."automatic_mails" (
    "market_id" VARCHAR(8) NOT NULL,
    "message" VARCHAR(32) NOT NULL,
    "account_id" UUID NOT NULL,
    "occasion" VARCHAR(40) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "state" VARCHAR(16) NOT NULL,
    "taken_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "automatic_mails_pkey" PRIMARY KEY ("market_id","message","account_id","occasion")
);

-- CreateTable
CREATE TABLE "notifications"."automatic_mail_switches" (
    "market_id" VARCHAR(8) NOT NULL,
    "message" VARCHAR(32) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "is_on" BOOLEAN NOT NULL,
    "version" INTEGER NOT NULL,
    "changed_at" TIMESTAMPTZ(6) NOT NULL,
    "changed_by_account_id" UUID NOT NULL,

    CONSTRAINT "automatic_mail_switches_pkey" PRIMARY KEY ("market_id","message")
);

-- CreateIndex: the retention purge and the counts.
CREATE INDEX "automatic_mails_market_id_taken_at_idx" ON "notifications"."automatic_mails"("market_id", "taken_at");

-- Hand-written: scope and value checks.
ALTER TABLE "notifications"."automatic_mails"
  ADD CONSTRAINT "automatic_mails_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "automatic_mails_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "automatic_mails_message_check" CHECK ("message" IN ('welcome', 'coupon-ending', 'win-back')),
  ADD CONSTRAINT "automatic_mails_occasion_check" CHECK ("occasion" ~ '^[0-9A-Za-z:.+-]+$'),
  ADD CONSTRAINT "automatic_mails_state_check" CHECK ("state" IN ('taken', 'sent', 'held-out', 'weekly-limit', 'no-consent', 'no-address', 'failed'));
ALTER TABLE "notifications"."automatic_mail_switches"
  ADD CONSTRAINT "automatic_mail_switches_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "automatic_mail_switches_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "automatic_mail_switches_message_check" CHECK ("message" IN ('welcome', 'coupon-ending', 'win-back')),
  ADD CONSTRAINT "automatic_mail_switches_version_check" CHECK ("version" >= 1);

-- Grants. Of an email only its state and instant change; a switch is never deleted.
GRANT SELECT, INSERT, DELETE ON TABLE "notifications"."automatic_mails" TO "mondapac_app";
GRANT UPDATE ("state", "taken_at") ON TABLE "notifications"."automatic_mails" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "notifications"."automatic_mail_switches" TO "mondapac_app";
GRANT UPDATE ("is_on", "version", "changed_at", "changed_by_account_id") ON TABLE "notifications"."automatic_mail_switches" TO "mondapac_app";
