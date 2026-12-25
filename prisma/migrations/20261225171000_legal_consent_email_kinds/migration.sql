-- The kinds of marketing email a customer agreed to, and the version of the words they agreed to
-- (marketing plan PR 5.1; docs/modules/legal/notes.md). Additive: the columns are nullable with no
-- default, so no row is rewritten, and a consent recorded before them keeps both empty. An API node
-- of the version before never writes them, and its writes still pass every CHECK.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- AlterTable
ALTER TABLE "legal"."marketing_consents" ADD COLUMN     "kinds" VARCHAR(32)[],
ADD COLUMN     "wording" VARCHAR(32);

-- AlterTable
ALTER TABLE "legal"."marketing_consent_changes" ADD COLUMN     "kinds" VARCHAR(32)[],
ADD COLUMN     "wording" VARCHAR(32);

-- Hand-written: closed lists, and the kinds and the words recorded together or not at all.
ALTER TABLE "legal"."marketing_consents"
  ADD CONSTRAINT "marketing_consents_kinds_check" CHECK (
    "kinds" <@ ARRAY['offers', 'news', 'cart-reminders', 'review-requests']::VARCHAR(32)[]
    AND array_position("kinds", NULL) IS NULL),
  ADD CONSTRAINT "marketing_consents_wording_check" CHECK ("wording" IN ('sign-up-1', 'settings-1', 'kinds-1')),
  ADD CONSTRAINT "marketing_consents_kinds_wording_check" CHECK (
    ("wording" IS NOT NULL) = (COALESCE(cardinality("kinds"), 0) > 0));
ALTER TABLE "legal"."marketing_consent_changes"
  ADD CONSTRAINT "marketing_consent_changes_kinds_check" CHECK (
    "kinds" <@ ARRAY['offers', 'news', 'cart-reminders', 'review-requests']::VARCHAR(32)[]
    AND array_position("kinds", NULL) IS NULL),
  ADD CONSTRAINT "marketing_consent_changes_wording_check" CHECK ("wording" IN ('sign-up-1', 'settings-1', 'kinds-1')),
  ADD CONSTRAINT "marketing_consent_changes_kinds_wording_check" CHECK (
    ("wording" IS NOT NULL) = (COALESCE(cardinality("kinds"), 0) > 0));

-- Grants. The history keeps INSERT and SELECT only, which cover its new columns.
GRANT UPDATE ("kinds", "wording") ON TABLE "legal"."marketing_consents" TO "mondapac_app";
