-- Back to accounting 1.3: the checks with Stripe only, and nothing can be closed. A difference between
-- two books of ours, or what an admin decided about one, is stored nowhere else: with one stored this
-- refuses to run. The runs of the newer checks stay (no run is ever removed), so the CHECK on their
-- name is NOT VALID: it holds for new rows.
BEGIN;
SET LOCAL lock_timeout = '5s';

LOCK TABLE "commission_payouts"."money_check_differences" IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "commission_payouts"."money_check_differences"
              WHERE "closed_at" IS NOT NULL
                 OR "check_name" IN ('seller-ledger', 'store-credit', 'commission-rewards')) THEN
    RAISE EXCEPTION 'a difference between our books, or a closed one, is stored: this migration cannot be reversed';
  END IF;
END; $$;

REVOKE UPDATE ("closed_at", "closed_by", "close_reason")
  ON TABLE "commission_payouts"."money_check_differences" FROM "mondapac_app";
DROP INDEX "commission_payouts"."money_check_differences_market_id_found_at_id_idx";

ALTER TABLE "commission_payouts"."money_check_runs"
  DROP CONSTRAINT "money_check_runs_check_name_check",
  ADD CONSTRAINT "money_check_runs_check_name_check" CHECK ("check_name" IN
    ('seller-transfers', 'buyer-payments', 'refunds', 'stripe-fees')) NOT VALID;

ALTER TABLE "commission_payouts"."money_check_differences"
  DROP CONSTRAINT "money_check_differences_check_name_check",
  DROP CONSTRAINT "money_check_differences_kind_check",
  DROP CONSTRAINT "money_check_differences_subject_type_check",
  DROP CONSTRAINT "money_check_differences_sides_check",
  DROP CONSTRAINT "money_check_differences_kind_sides_check",
  DROP CONSTRAINT "money_check_differences_closed_check",
  ADD CONSTRAINT "money_check_differences_check_name_check" CHECK ("check_name" IN
    ('seller-transfers', 'buyer-payments', 'refunds', 'stripe-fees')),
  ADD CONSTRAINT "money_check_differences_kind_check" CHECK ("kind" IN
    ('only-at-stripe', 'only-here', 'amount', 'currency', 'state', 'account', 'reversed', 'market',
     'reference', 'unreadable', 'payout-state', 'payout-amount', 'payout-reversed')),
  ADD CONSTRAINT "money_check_differences_subject_type_check" CHECK ("subject_type" IN
    ('order', 'refund', 'payout', 'fee', 'stripe-object')),
  ADD CONSTRAINT "money_check_differences_sides_check" CHECK (
    ("ours_minor" IS NULL) = ("ours_currency" IS NULL)
    AND ("stripe_minor" IS NULL) = ("stripe_currency" IS NULL)
    AND ("ours_state" IS NULL OR "ours_minor" IS NOT NULL)
    AND ("stripe_state" IS NULL OR "stripe_minor" IS NOT NULL)
    AND ("ours_minor" IS NULL OR "ours_minor" >= 0)
    AND ("stripe_minor" IS NULL OR "stripe_minor" >= 0)
    AND ("ours_currency" IS NULL OR "ours_currency" ~ '^[A-Z]{3}$')
    AND ("stripe_currency" IS NULL OR "stripe_currency" ~ '^[A-Z]{3}$')),
  ADD CONSTRAINT "money_check_differences_kind_sides_check" CHECK (
    CASE "kind"
      WHEN 'only-at-stripe' THEN "ours_minor" IS NULL AND "stripe_minor" IS NOT NULL
        AND "provider_ref" IS NOT NULL
      WHEN 'only-here' THEN "ours_minor" IS NOT NULL AND "stripe_minor" IS NULL
      WHEN 'unreadable' THEN "ours_minor" IS NULL AND "stripe_minor" IS NULL
        AND "provider_ref" IS NOT NULL
      WHEN 'currency' THEN "ours_minor" IS NOT NULL AND "stripe_minor" IS NOT NULL
        AND "ours_currency" <> "stripe_currency"
      WHEN 'state' THEN "ours_state" IS NOT NULL AND "stripe_state" IS NOT NULL
        AND "ours_state" <> "stripe_state"
      WHEN 'payout-state' THEN "ours_state" IS NOT NULL AND "stripe_state" IS NOT NULL
      WHEN 'payout-amount' THEN "ours_minor" IS NOT NULL AND "stripe_minor" IS NOT NULL
        AND ("ours_minor" <> "stripe_minor" OR "ours_currency" <> "stripe_currency")
      WHEN 'amount' THEN "ours_minor" IS NOT NULL AND "stripe_minor" IS NOT NULL
        AND "ours_minor" <> "stripe_minor"
      WHEN 'reversed' THEN "ours_minor" IS NOT NULL AND "stripe_minor" IS NOT NULL
        AND "ours_minor" <> "stripe_minor"
      WHEN 'payout-reversed' THEN "ours_minor" IS NOT NULL AND "stripe_minor" IS NOT NULL
        AND "ours_minor" <> "stripe_minor"
      ELSE "ours_minor" IS NOT NULL AND "stripe_minor" IS NOT NULL
    END),
  ADD CONSTRAINT "money_check_differences_closed_check" CHECK (
    num_nonnulls("closed_at", "closed_by", "close_reason") IN (0, 3)
    AND ("closed_at" IS NULL OR "closed_at" >= "found_at")
    AND ("close_reason" IS NULL OR "close_reason" ~ '^[a-z][a-z-]{1,31}$'));
COMMIT;
