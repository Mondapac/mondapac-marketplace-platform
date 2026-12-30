-- What follows when an approved seller has paid orders and no payout account (lawyer's answer 8, 26 Dec 2026;
-- Seller terms section 3).
--   settings.law_rule_versions: the rule `seller-payout-account`. Every Market starts with "nothing": nothing
--   here writes to a seller, stops one or holds money.
--   sellers.payout_account_cases: until when a seller can finish its account, and what it was told.
--   sellers.buying_gate_states: one more reason, for sellers whose days are over.
-- The changed tables are small, so their checks are added and validated together.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;

-- CreateTable
CREATE TABLE "sellers"."payout_account_cases" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "opened_at" TIMESTAMPTZ(6) NOT NULL,
    "due_at" TIMESTAMPTZ(6) NOT NULL,
    "review_at" TIMESTAMPTZ(6),
    "time_zone" TEXT NOT NULL,
    "stops" BOOLEAN NOT NULL,
    "checking" BOOLEAN NOT NULL,
    "told_at" TIMESTAMPTZ(6),
    "reminded_at" TIMESTAMPTZ(6),
    "stopped_notice_at" TIMESTAMPTZ(6),
    "review_notice_at" TIMESTAMPTZ(6),
    "closed_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL,

    CONSTRAINT "payout_account_cases_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "payout_account_cases_market_id_seller_id_opened_at_idx" ON "sellers"."payout_account_cases"("market_id", "seller_id", "opened_at");

-- AddForeignKey
ALTER TABLE "sellers"."payout_account_cases" ADD CONSTRAINT "payout_account_cases_market_id_seller_id_fkey" FOREIGN KEY ("market_id", "seller_id") REFERENCES "sellers"."seller_files"("market_id", "seller_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written from here.
ALTER TABLE "sellers"."payout_account_cases"
  ADD CONSTRAINT "payout_account_cases_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "payout_account_cases_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "payout_account_cases_time_zone_check" CHECK (char_length("time_zone") BETWEEN 1 AND 64),
  ADD CONSTRAINT "payout_account_cases_due_at_check" CHECK ("due_at" > "opened_at"),
  ADD CONSTRAINT "payout_account_cases_review_at_check" CHECK ("review_at" > "due_at"),
  ADD CONSTRAINT "payout_account_cases_reminded_at_check" CHECK ("reminded_at" >= "opened_at"),
  ADD CONSTRAINT "payout_account_cases_stopped_notice_at_check" CHECK ("stopped_notice_at" >= "due_at"),
  ADD CONSTRAINT "payout_account_cases_review_notice_at_check" CHECK (
    "review_notice_at" IS NULL OR ("review_at" IS NOT NULL AND "review_notice_at" >= "review_at")),
  -- told_at and closed_at have no lower bound: other nodes stamp them by their own clocks.
  ADD CONSTRAINT "payout_account_cases_stop_was_told_check" CHECK (
    "stopped_notice_at" IS NULL OR "told_at" IS NOT NULL),
  ADD CONSTRAINT "payout_account_cases_review_after_stop_check" CHECK (
    "review_notice_at" IS NULL OR "stopped_notice_at" IS NOT NULL),
  ADD CONSTRAINT "payout_account_cases_version_check" CHECK ("version" >= 1);

-- One open case per seller; two runs of the job at once write one. The gate and the job read by it.
CREATE UNIQUE INDEX "payout_account_cases_market_id_seller_id_open_key"
  ON "sellers"."payout_account_cases" ("market_id", "seller_id")
  WHERE "closed_at" IS NULL;

GRANT SELECT, INSERT ON TABLE "sellers"."payout_account_cases" TO "mondapac_app";
GRANT UPDATE ("stops", "checking", "told_at", "reminded_at", "stopped_notice_at", "review_notice_at",
    "closed_at", "version")
  ON TABLE "sellers"."payout_account_cases" TO "mondapac_app";

ALTER TABLE "sellers"."buying_gate_states"
  DROP CONSTRAINT "buying_gate_states_closed_reason_check",
  ADD CONSTRAINT "buying_gate_states_closed_reason_check" CHECK (
    "closed_reason" IN ('no-answer', 'not-settled', 'difference-overdue', 'not-registered',
      'terms-not-accepted', 'no-payout-account'));

-- The same names and limits as the registry in modules/settings/domain/law-rules.ts.
ALTER TABLE "settings"."law_rule_versions"
  DROP CONSTRAINT "law_rule_versions_rule_check",
  ADD CONSTRAINT "law_rule_versions_rule_check" CHECK (
    "rule" IN ('accounting-packages', 'area-waiting-list', 'behaviour', 'buyer-terms-notice',
      'buying-gate', 'commission-returned', 'commission-tax', 'diet-reports', 'email-mark',
      'invoice-limits', 'marketing-mail', 'own-tax-costs', 'plan-notice', 'platform-discount-tax',
      'points-notice', 'seller-applications', 'seller-payout-account',
      'seller-registration-warning', 'seller-terms-acceptance',
      'sign-in-records', 'tax-status-evidence', 'tax-year', 'unverified-accounts', 'was-price')),
  ADD CONSTRAINT "law_rule_versions_seller_payout_account_check" CHECK (
    CASE WHEN "rule" <> 'seller-payout-account' THEN true
      WHEN jsonb_typeof("values") <> 'object' THEN false
      ELSE "values" - 'whenMissing' - 'stopDays' - 'reminderDays' - 'reviewDays' = '{}'::jsonb
        AND COALESCE("values" -> 'whenMissing' IN ('"nothing"', '"remind-only"', '"stop-sales"'), false)
        AND "settings"."law_rule_number_fits"("values" -> 'stopDays', 30, 88)
        AND "settings"."law_rule_number_fits"("values" -> 'reminderDays', 1, 29)
        AND "settings"."law_rule_number_fits"("values" -> 'reviewDays', 60, 89)
        AND ("values" ->> 'reviewDays')::numeric > ("values" ->> 'stopDays')::numeric
    END);

COMMIT;
