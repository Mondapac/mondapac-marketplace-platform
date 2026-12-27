-- Buyers and the Terms of use (lawyer's answer 24, 26 Dec 2026).
--   legal.buyer_terms_acceptances: which version a customer accepted by signing up or ordering.
--   notifications.terms_notices: which customer was told about which new version.
--   settings.law_rule_versions: the rule `buyer-terms-notice`, which decides whether customers are told
--   at all. Every Market starts with "not told": nothing here writes to a customer.
-- The changed table is small, so its checks are added and validated together.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;

-- CreateTable
CREATE TABLE "legal"."buyer_terms_acceptances" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "account_id" UUID NOT NULL,
    "act" VARCHAR(16) NOT NULL,
    "order_id" UUID,
    "version_no" INTEGER NOT NULL,
    "page_version_id" UUID NOT NULL,
    "text_hash" TEXT NOT NULL,
    "accepted_at" TIMESTAMPTZ(6) NOT NULL,
    "correlation_id" TEXT NOT NULL,

    CONSTRAINT "buyer_terms_acceptances_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "buyer_terms_acceptances_market_id_account_id_version_no_key" ON "legal"."buyer_terms_acceptances"("market_id", "account_id", "version_no");

-- CreateTable
CREATE TABLE "notifications"."terms_notices" (
    "market_id" VARCHAR(8) NOT NULL,
    "version_no" INTEGER NOT NULL,
    "account_id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "attempts" SMALLINT NOT NULL,
    "next_try_at" TIMESTAMPTZ(6) NOT NULL,
    "applies_from" DATE NOT NULL,
    "sent_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "terms_notices_pkey" PRIMARY KEY ("market_id","version_no","account_id")
);

-- Hand-written from here.
ALTER TABLE "legal"."buyer_terms_acceptances"
  ADD CONSTRAINT "buyer_terms_acceptances_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "buyer_terms_acceptances_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "buyer_terms_acceptances_act_check" CHECK ("act" IN ('sign-up', 'order')),
  ADD CONSTRAINT "buyer_terms_acceptances_order_id_check" CHECK (("act" = 'order') = ("order_id" IS NOT NULL)),
  ADD CONSTRAINT "buyer_terms_acceptances_version_no_check" CHECK ("version_no" >= 1),
  ADD CONSTRAINT "buyer_terms_acceptances_text_hash_check" CHECK ("text_hash" ~ '^sha256:[0-9a-f]{64}$'),
  ADD CONSTRAINT "buyer_terms_acceptances_correlation_id_check" CHECK ("correlation_id" ~ '^[A-Za-z0-9._-]{8,128}$');

-- For every role: an acceptance is never changed, and the table is never emptied at once.
CREATE TRIGGER "buyer_terms_acceptances_no_update" BEFORE UPDATE ON "legal"."buyer_terms_acceptances"
  FOR EACH ROW EXECUTE FUNCTION "legal"."reject_mutation"();
CREATE TRIGGER "buyer_terms_acceptances_no_truncate" BEFORE TRUNCATE ON "legal"."buyer_terms_acceptances"
  FOR EACH STATEMENT EXECUTE FUNCTION "legal"."reject_mutation"();

ALTER TABLE "notifications"."terms_notices"
  ADD CONSTRAINT "terms_notices_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "terms_notices_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "terms_notices_version_no_check" CHECK ("version_no" >= 1),
  ADD CONSTRAINT "terms_notices_attempts_check" CHECK ("attempts" > 0);

GRANT SELECT, INSERT ON TABLE "legal"."buyer_terms_acceptances" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "notifications"."terms_notices" TO "mondapac_app";
GRANT UPDATE ("attempts", "next_try_at", "applies_from", "sent_at") ON TABLE "notifications"."terms_notices" TO "mondapac_app";

-- The same names and limits as the registry in modules/settings/domain/law-rules.ts.
ALTER TABLE "settings"."law_rule_versions"
  DROP CONSTRAINT "law_rule_versions_rule_check",
  ADD CONSTRAINT "law_rule_versions_rule_check" CHECK (
    "rule" IN ('area-waiting-list', 'behaviour', 'buyer-terms-notice', 'commission-tax', 'diet-reports', 'email-mark',
      'invoice-limits', 'marketing-mail', 'plan-notice', 'platform-discount-tax', 'points-notice',
      'seller-applications', 'seller-registration-warning', 'seller-terms-acceptance',
      'sign-in-records', 'tax-status-evidence', 'tax-year', 'unverified-accounts', 'was-price')),
  ADD CONSTRAINT "law_rule_versions_buyer_terms_notice_check" CHECK (
    CASE WHEN "rule" <> 'buyer-terms-notice' THEN true
      WHEN jsonb_typeof("values") <> 'object' THEN false
      ELSE "values" - 'whenTermsChange' - 'noticeDays' = '{}'::jsonb
        AND COALESCE("values" -> 'whenTermsChange' IN ('"not-told"', '"email"'), false)
        AND "settings"."law_rule_number_fits"("values" -> 'noticeDays', 14, 90)
    END);

COMMIT;
