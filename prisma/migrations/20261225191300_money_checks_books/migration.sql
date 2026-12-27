-- The checks of our own books beside those with Stripe, and closing a difference (accounting 1.4;
-- docs/design/data/commission-payouts.md 3.3c, docs/design/domain/commission-payouts.md 4.9b).
-- `seller-ledger`, `store-credit` and `commission-rewards` compare two books of ours: `ours_` is the
-- first one the check names, `stripe_` the other one.
--
-- The two tables are as new as accounting 1.3: at most some hundred rows, so the wider CHECKs are
-- validated at once. Nothing to backfill.
SET lock_timeout = '5s';

ALTER TABLE "commission_payouts"."money_check_differences"
  DROP CONSTRAINT "money_check_differences_check_name_check",
  DROP CONSTRAINT "money_check_differences_kind_check",
  DROP CONSTRAINT "money_check_differences_subject_type_check",
  DROP CONSTRAINT "money_check_differences_sides_check",
  DROP CONSTRAINT "money_check_differences_kind_sides_check",
  DROP CONSTRAINT "money_check_differences_closed_check",
  ADD CONSTRAINT "money_check_differences_check_name_check" CHECK ("check_name" IN
    ('seller-transfers', 'buyer-payments', 'refunds', 'stripe-fees',
     'seller-ledger', 'store-credit', 'commission-rewards')),
  -- A kind belongs to its book check; the kinds of accounting 1.3 only to the checks with Stripe.
  ADD CONSTRAINT "money_check_differences_kind_check" CHECK (
    CASE "check_name"
      WHEN 'seller-ledger' THEN "kind" IN
        ('order-paid', 'journal-payable', 'journal-transit', 'journal-cash')
      WHEN 'store-credit' THEN "kind" IN
        ('credit-postings', 'credit-lots', 'credit-held', 'credit-holds-account', 'credit-journal')
      WHEN 'commission-rewards' THEN "kind" = 'reward-entries'
      ELSE "kind" IN
        ('only-at-stripe', 'only-here', 'amount', 'currency', 'state', 'account', 'reversed', 'market',
         'reference', 'unreadable', 'payout-state', 'payout-amount', 'payout-reversed')
    END),
  ADD CONSTRAINT "money_check_differences_subject_type_check" CHECK (
    CASE "check_name"
      WHEN 'seller-ledger' THEN
        "subject_type" = CASE "kind" WHEN 'order-paid' THEN 'seller-order' ELSE 'payout' END
      WHEN 'store-credit' THEN
        "subject_type" = CASE "kind" WHEN 'credit-journal' THEN 'wallet-journal' ELSE 'wallet-account' END
      WHEN 'commission-rewards' THEN "subject_type" = 'commission-reward'
      ELSE "subject_type" IN ('order', 'refund', 'payout', 'fee', 'stripe-object')
    END),
  -- An amount of Stripe's is never below zero. A book of ours that is wrong can be.
  ADD CONSTRAINT "money_check_differences_sides_check" CHECK (
    ("ours_minor" IS NULL) = ("ours_currency" IS NULL)
    AND ("stripe_minor" IS NULL) = ("stripe_currency" IS NULL)
    AND ("ours_state" IS NULL OR "ours_minor" IS NOT NULL)
    AND ("stripe_state" IS NULL OR "stripe_minor" IS NOT NULL)
    AND ("check_name" IN ('seller-ledger', 'store-credit', 'commission-rewards')
      OR (("ours_minor" IS NULL OR "ours_minor" >= 0)
        AND ("stripe_minor" IS NULL OR "stripe_minor" >= 0)))
    AND ("ours_currency" IS NULL OR "ours_currency" ~ '^[A-Z]{3}$')
    AND ("stripe_currency" IS NULL OR "stripe_currency" ~ '^[A-Z]{3}$')),
  -- What each kind says, and that the two sides really differ in it. A credit entry without a single
  -- posting is wrong with zero on both sides.
  ADD CONSTRAINT "money_check_differences_kind_sides_check" CHECK (
    CASE
      WHEN "check_name" IN ('seller-ledger', 'store-credit', 'commission-rewards') THEN
        "ours_minor" IS NOT NULL AND "stripe_minor" IS NOT NULL
        AND ("ours_minor" <> "stripe_minor" OR "kind" = 'credit-journal')
        AND "ours_currency" = "stripe_currency"
        AND "ours_state" IS NULL AND "stripe_state" IS NULL AND "provider_ref" IS NULL
      WHEN "kind" = 'only-at-stripe' THEN "ours_minor" IS NULL AND "stripe_minor" IS NOT NULL
        AND "provider_ref" IS NOT NULL
      WHEN "kind" = 'only-here' THEN "ours_minor" IS NOT NULL AND "stripe_minor" IS NULL
      WHEN "kind" = 'unreadable' THEN "ours_minor" IS NULL AND "stripe_minor" IS NULL
        AND "provider_ref" IS NOT NULL
      WHEN "kind" = 'currency' THEN "ours_minor" IS NOT NULL AND "stripe_minor" IS NOT NULL
        AND "ours_currency" <> "stripe_currency"
      WHEN "kind" = 'state' THEN "ours_state" IS NOT NULL AND "stripe_state" IS NOT NULL
        AND "ours_state" <> "stripe_state"
      WHEN "kind" = 'payout-state' THEN "ours_state" IS NOT NULL AND "stripe_state" IS NOT NULL
      WHEN "kind" = 'payout-amount' THEN "ours_minor" IS NOT NULL AND "stripe_minor" IS NOT NULL
        AND ("ours_minor" <> "stripe_minor" OR "ours_currency" <> "stripe_currency")
      WHEN "kind" IN ('amount', 'reversed', 'payout-reversed') THEN
        "ours_minor" IS NOT NULL AND "stripe_minor" IS NOT NULL AND "ours_minor" <> "stripe_minor"
      ELSE "ours_minor" IS NOT NULL AND "stripe_minor" IS NOT NULL
    END),
  -- An admin closes a difference with one of these words; none was closed before this version.
  ADD CONSTRAINT "money_check_differences_closed_check" CHECK (
    num_nonnulls("closed_at", "closed_by", "close_reason") IN (0, 3)
    AND ("closed_at" IS NULL OR "closed_at" >= "found_at")
    AND ("close_reason" IS NULL OR "close_reason" IN
      ('books-corrected', 'stripe-corrected', 'money-recovered', 'expected', 'test-data')));

-- After the differences: a night writes its differences before its run, so the two never wait for each
-- other in a circle.
ALTER TABLE "commission_payouts"."money_check_runs"
  DROP CONSTRAINT "money_check_runs_check_name_check",
  ADD CONSTRAINT "money_check_runs_check_name_check" CHECK ("check_name" IN
    ('seller-transfers', 'buyer-payments', 'refunds', 'stripe-fees',
     'seller-ledger', 'store-credit', 'commission-rewards'));

-- The list of the page Money checks, newest first.
CREATE INDEX "money_check_differences_market_id_found_at_id_idx"
  ON "commission_payouts"."money_check_differences" ("market_id", "found_at" DESC, "id" DESC);

-- Closing: the guard lets each of the three be set once.
GRANT UPDATE ("closed_at", "closed_by", "close_reason")
  ON TABLE "commission_payouts"."money_check_differences" TO "mondapac_app";
