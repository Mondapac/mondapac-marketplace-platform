-- The waiting list of areas that take no sellers yet (seller sign-up journey PR 1.4; sellers data design
-- 3.16).
--   sellers.area_waiting_entries: one row per request, its address sealed with a key of its own.
--   sellers.rate_counters: three more kinds, the caps of the list.
--   settings.law_rule_versions and law_rule_holds: the law rule `area-waiting-list` (ADR-0076), how many
--   months a confirmed row waits for its area.
-- A new, empty table. The checks of three existing tables are swapped under an exclusive lock that is held
-- to the end: rate_counters holds two days of counters, the other two a handful of rows.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;

-- CreateTable
CREATE TABLE "sellers"."area_waiting_entries" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "email_ciphertext" TEXT NOT NULL,
    "email_index" BYTEA NOT NULL,
    "postcode" TEXT NOT NULL,
    "consent_version" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "confirmed_at" TIMESTAMPTZ(6),
    "mail_attempts" SMALLINT NOT NULL,
    "next_mail_at" TIMESTAMPTZ(6),

    CONSTRAINT "area_waiting_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "area_waiting_entries_market_id_created_at_idx" ON "sellers"."area_waiting_entries"("market_id", "created_at");

-- Hand-written: one confirmed place per address, and the reads by postcode (who is due, how many wait).
CREATE UNIQUE INDEX "area_waiting_entries_confirmed_email_key"
  ON "sellers"."area_waiting_entries"("market_id", "email_index") WHERE "confirmed_at" IS NOT NULL;
CREATE INDEX "area_waiting_entries_confirmed_postcode_idx"
  ON "sellers"."area_waiting_entries"("market_id", "postcode") WHERE "confirmed_at" IS NOT NULL;

ALTER TABLE "sellers"."area_waiting_entries"
  ADD CONSTRAINT "area_waiting_entries_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "area_waiting_entries_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  -- A sealed value never holds an @: an address stored in clear is refused.
  ADD CONSTRAINT "area_waiting_entries_email_ciphertext_check" CHECK (
    char_length("email_ciphertext") BETWEEN 1 AND 2000 AND position('@' in "email_ciphertext") = 0),
  ADD CONSTRAINT "area_waiting_entries_email_index_check" CHECK (octet_length("email_index") = 32),
  ADD CONSTRAINT "area_waiting_entries_postcode_check" CHECK (char_length("postcode") BETWEEN 1 AND 16),
  ADD CONSTRAINT "area_waiting_entries_consent_version_check" CHECK (
    "consent_version" ~ '^[a-z][a-z0-9-]{1,49}$'),
  ADD CONSTRAINT "area_waiting_entries_confirmed_at_check" CHECK ("confirmed_at" >= "created_at"),
  -- Only a confirmed address is ever told that its area is open.
  ADD CONSTRAINT "area_waiting_entries_mail_check" CHECK (
    "mail_attempts" BETWEEN 0 AND 100
    AND (("mail_attempts" = 0) = ("next_mail_at" IS NULL))
    AND ("mail_attempts" = 0 OR "confirmed_at" IS NOT NULL));

-- Grants (database-designer): who asked, for which postcode and under which text never changes.
GRANT SELECT, INSERT, DELETE ON TABLE "sellers"."area_waiting_entries" TO "mondapac_app";
GRANT UPDATE ("confirmed_at", "mail_attempts", "next_mail_at")
  ON TABLE "sellers"."area_waiting_entries" TO "mondapac_app";

ALTER TABLE "sellers"."rate_counters"
  DROP CONSTRAINT "rate_counters_kind_check",
  ADD CONSTRAINT "rate_counters_kind_check" CHECK ("kind" IN (
    'bulk.admin', 'lookup.account', 'lookup.admin', 'lookup.market', 'lookup.origin',
    'reviewer-notice.market', 'reviewer-notice.seller', 'save.account.day', 'save.account.minute',
    'slug-check.account.day', 'slug-check.account.minute', 'store-image.account.day',
    'store-image.account.minute', 'submit.file', 'waiting.address', 'waiting.market',
    'waiting.origin', 'withdraw.file')) NOT VALID;

ALTER TABLE "settings"."law_rule_versions"
  DROP CONSTRAINT "law_rule_versions_rule_check",
  ADD CONSTRAINT "law_rule_versions_rule_check" CHECK (
    "rule" IN ('area-waiting-list', 'behaviour', 'diet-reports', 'email-mark', 'invoice-limits',
      'marketing-mail', 'plan-notice', 'platform-discount-tax', 'points-notice', 'seller-applications',
      'sign-in-records', 'tax-status-evidence', 'tax-year', 'unverified-accounts', 'was-price')) NOT VALID,
  ADD CONSTRAINT "law_rule_versions_area_waiting_list_check" CHECK (
    CASE WHEN "rule" <> 'area-waiting-list' THEN true
      WHEN jsonb_typeof("values") <> 'object' THEN false
      ELSE "values" - 'months' = '{}'::jsonb
        AND "settings"."law_rule_number_fits"("values" -> 'months', 1, 36)
    END) NOT VALID;
ALTER TABLE "settings"."law_rule_holds"
  DROP CONSTRAINT "law_rule_holds_rule_check",
  ADD CONSTRAINT "law_rule_holds_rule_check" CHECK ("rule" IN ('area-waiting-list',
    'tax-status-evidence', 'seller-applications', 'email-mark', 'sign-in-records',
    'unverified-accounts', 'behaviour', 'diet-reports')) NOT VALID;

ALTER TABLE "sellers"."rate_counters" VALIDATE CONSTRAINT "rate_counters_kind_check";
ALTER TABLE "settings"."law_rule_versions"
  VALIDATE CONSTRAINT "law_rule_versions_rule_check",
  VALIDATE CONSTRAINT "law_rule_versions_area_waiting_list_check";
ALTER TABLE "settings"."law_rule_holds" VALIDATE CONSTRAINT "law_rule_holds_rule_check";

COMMIT;
