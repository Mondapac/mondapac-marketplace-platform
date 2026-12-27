-- The seller accepts a new version of the Seller terms (lawyer's answer 10, 26 Dec 2026).
--   settings.law_rule_versions: the rule `seller-terms-acceptance`, which decides whether sellers are
--   asked at all. Every Market starts with "not asked": nothing here writes to a seller or stops one.
--   sellers.terms_requests: who was asked for which version, until when, and what became of it.
--   sellers.buying_gate_states: one more reason, for sellers who did not accept in time.
-- The changed tables are small, so their checks are added and validated together.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;

-- CreateTable
CREATE TABLE "sellers"."terms_requests" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "version_no" INTEGER NOT NULL,
    "asked_at" TIMESTAMPTZ(6) NOT NULL,
    "due_at" TIMESTAMPTZ(6) NOT NULL,
    "time_zone" TEXT NOT NULL,
    "stops" BOOLEAN NOT NULL,
    "told_at" TIMESTAMPTZ(6),
    "reminded_at" TIMESTAMPTZ(6),
    "stopped_notice_at" TIMESTAMPTZ(6),
    "accepted_at" TIMESTAMPTZ(6),
    "closed_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL,

    CONSTRAINT "terms_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "terms_requests_market_id_seller_id_asked_at_idx" ON "sellers"."terms_requests"("market_id", "seller_id", "asked_at");

-- AddForeignKey
ALTER TABLE "sellers"."terms_requests" ADD CONSTRAINT "terms_requests_market_id_seller_id_fkey" FOREIGN KEY ("market_id", "seller_id") REFERENCES "sellers"."seller_files"("market_id", "seller_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written from here.
ALTER TABLE "sellers"."terms_requests"
  ADD CONSTRAINT "terms_requests_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "terms_requests_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "terms_requests_version_no_check" CHECK ("version_no" >= 1),
  ADD CONSTRAINT "terms_requests_time_zone_check" CHECK (char_length("time_zone") BETWEEN 1 AND 64),
  -- A request that follows one whose sales had stopped keeps that end, which lies before it.
  ADD CONSTRAINT "terms_requests_due_at_check" CHECK (
    "due_at" > "asked_at" OR "stopped_notice_at" IS NOT NULL),
  ADD CONSTRAINT "terms_requests_reminded_at_check" CHECK ("reminded_at" >= "asked_at"),
  ADD CONSTRAINT "terms_requests_stopped_notice_at_check" CHECK (
    "stopped_notice_at" >= "asked_at" AND "stopped_notice_at" >= "due_at"),
  -- told_at, accepted_at and closed_at have no lower bound: other nodes stamp them by their own clocks.
  ADD CONSTRAINT "terms_requests_stop_was_told_check" CHECK (
    "stopped_notice_at" IS NULL OR "told_at" IS NOT NULL),
  ADD CONSTRAINT "terms_requests_end_check" CHECK ("accepted_at" IS NULL OR "closed_at" IS NULL),
  ADD CONSTRAINT "terms_requests_version_check" CHECK ("version" >= 1);

-- One open request per seller; two runs of the job at once write one. The gate and the job read by it.
CREATE UNIQUE INDEX "terms_requests_market_id_seller_id_open_key"
  ON "sellers"."terms_requests" ("market_id", "seller_id")
  WHERE "accepted_at" IS NULL AND "closed_at" IS NULL;

GRANT SELECT, INSERT ON TABLE "sellers"."terms_requests" TO "mondapac_app";
GRANT UPDATE ("stops", "told_at", "reminded_at", "stopped_notice_at", "accepted_at", "closed_at", "version")
  ON TABLE "sellers"."terms_requests" TO "mondapac_app";

ALTER TABLE "sellers"."buying_gate_states"
  DROP CONSTRAINT "buying_gate_states_closed_reason_check",
  ADD CONSTRAINT "buying_gate_states_closed_reason_check" CHECK (
    "closed_reason" IN ('no-answer', 'not-settled', 'difference-overdue', 'not-registered',
      'terms-not-accepted'));

-- The same names and limits as the registry in modules/settings/domain/law-rules.ts.
ALTER TABLE "settings"."law_rule_versions"
  DROP CONSTRAINT "law_rule_versions_rule_check",
  ADD CONSTRAINT "law_rule_versions_rule_check" CHECK (
    "rule" IN ('area-waiting-list', 'behaviour', 'commission-tax', 'diet-reports', 'email-mark',
      'invoice-limits', 'marketing-mail', 'plan-notice', 'platform-discount-tax', 'points-notice',
      'seller-applications', 'seller-registration-warning', 'seller-terms-acceptance',
      'sign-in-records',
      'tax-status-evidence', 'tax-year', 'unverified-accounts', 'was-price')),
  ADD CONSTRAINT "law_rule_versions_seller_terms_acceptance_check" CHECK (
    CASE WHEN "rule" <> 'seller-terms-acceptance' THEN true
      WHEN jsonb_typeof("values") <> 'object' THEN false
      ELSE "values" - 'whenNew' - 'acceptDays' - 'reminderDays' = '{}'::jsonb
        AND COALESCE("values" -> 'whenNew' IN ('"not-asked"', '"remind-only"', '"stop-sales"'), false)
        AND "settings"."law_rule_number_fits"("values" -> 'acceptDays', 30, 365)
        AND "settings"."law_rule_number_fits"("values" -> 'reminderDays', 1, 29)
    END);

COMMIT;
