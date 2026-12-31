-- The notice about the Stripe balance names a transfer permitted above the limit that waits, and says
-- what must be added (docs/design/domain/commission-payouts.md 4.15). New columns only; the row of the
-- last run reads as "nothing known" until the next run writes them.
SET lock_timeout = '5s';

ALTER TABLE "commission_payouts"."payout_funding_checks"
  ADD COLUMN "missing_minor" BIGINT,
  ADD COLUMN "above_limit_payout_id" UUID,
  ADD COLUMN "above_limit_minor" BIGINT,
  ADD COLUMN "above_limit_count" INTEGER NOT NULL DEFAULT 0;

-- Not compared with "waiting_count": a worker of the version before writes that one alone.
ALTER TABLE "commission_payouts"."payout_funding_checks"
  ADD CONSTRAINT "payout_funding_checks_missing_check" CHECK ("missing_minor" > 0),
  ADD CONSTRAINT "payout_funding_checks_above_limit_check" CHECK (
    "above_limit_count" >= 0
    AND ("above_limit_payout_id" IS NULL) = ("above_limit_count" = 0)
    AND ("above_limit_minor" IS NULL) = ("above_limit_count" = 0)
    AND "above_limit_minor" > 0);

GRANT UPDATE ("missing_minor", "above_limit_payout_id", "above_limit_minor", "above_limit_count")
  ON TABLE "commission_payouts"."payout_funding_checks" TO "mondapac_app";
