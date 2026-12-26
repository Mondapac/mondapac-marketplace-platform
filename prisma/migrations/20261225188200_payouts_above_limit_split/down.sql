-- Reverses 20261225188200_payouts_above_limit_split. It refuses to run once a split, a payout approved
-- for that reason or a permit is stored: those rows are money decisions, and the old rules cannot
-- hold them.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

LOCK TABLE "commission_payouts"."payouts", "payments"."transfer_permits" IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "commission_payouts"."payouts"
              WHERE "split_id" IS NOT NULL OR "approval_reason" = 'above-limit')
     OR EXISTS (SELECT 1 FROM "payments"."transfer_permits") THEN
    RAISE EXCEPTION 'a payout above the transfer limit is stored: this migration cannot be reversed';
  END IF;
END; $$;

DROP TABLE "payments"."transfer_permits";
DROP FUNCTION "payments"."transfer_permits_reject_mutation"();

DROP TRIGGER "payouts_split" ON "commission_payouts"."payouts";
DROP FUNCTION "commission_payouts"."check_payout_split"();
DROP INDEX "commission_payouts"."payouts_market_id_voided_parts_idx";
DROP INDEX "commission_payouts"."payouts_market_id_seller_id_queued_tail_key";
DROP INDEX "commission_payouts"."payouts_market_id_split_id_part_no_key";

-- The guards as 20261029233000 made them.
CREATE OR REPLACE FUNCTION "commission_payouts"."payouts_guard_update"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  mutable text[] := ARRAY['state', 'approved_by', 'approved_at', 'approved_transfer_minor',
    'transfer_execution_id', 'outcome_code', 'instructing_at', 'abandoned_at', 'state_changed_at',
    'version'];
BEGIN
  IF (to_jsonb(NEW) - mutable) IS DISTINCT FROM (to_jsonb(OLD) - mutable) THEN
    RAISE EXCEPTION 'commission_payouts.payouts: only the state columns of a payout may change'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."state" IN ('paid', 'failed', 'not-sent', 'voided', 'settled-by-netting') THEN
    RAISE EXCEPTION 'commission_payouts.payouts: a payout in a final state never changes'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."state" <> OLD."state" AND NOT (
       (OLD."state" = 'pending' AND NEW."state" IN ('instructing', 'voided'))
    OR (OLD."state" = 'awaiting-approval' AND NEW."state" IN ('approved', 'voided'))
    OR (OLD."state" = 'approved' AND NEW."state" IN ('instructing', 'voided'))
    OR (OLD."state" = 'instructing' AND NEW."state" IN ('instructed', 'not-sent'))
    OR (OLD."state" = 'instructed' AND NEW."state" IN ('paid', 'failed'))) THEN
    RAISE EXCEPTION 'commission_payouts.payouts: % -> % is not a transition of a payout',
      OLD."state", NEW."state" USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."approved_by" IS NOT NULL AND (
       NEW."approved_by" IS DISTINCT FROM OLD."approved_by"
    OR NEW."approved_at" IS DISTINCT FROM OLD."approved_at"
    OR NEW."approved_transfer_minor" IS DISTINCT FROM OLD."approved_transfer_minor") THEN
    RAISE EXCEPTION 'commission_payouts.payouts: an approval is written once'
      USING ERRCODE = 'restrict_violation';
  END IF;
  -- The transfer id is written once, and only with the move from instructing to instructed.
  IF NEW."transfer_execution_id" IS DISTINCT FROM OLD."transfer_execution_id" AND NOT (
       OLD."transfer_execution_id" IS NULL AND NEW."transfer_execution_id" IS NOT NULL
       AND OLD."state" = 'instructing' AND NEW."state" = 'instructed') THEN
    RAISE EXCEPTION 'commission_payouts.payouts: the transfer id is written once'
      USING ERRCODE = 'restrict_violation';
  END IF;
  -- The two clocks the send timeout and the quarantine run on are written once: the moment the
  -- payout became instructing, and the moment its key was fenced (while it is instructing).
  IF NEW."instructing_at" IS DISTINCT FROM OLD."instructing_at" AND NOT (
       OLD."instructing_at" IS NULL AND NEW."instructing_at" IS NOT NULL
       AND OLD."state" <> 'instructing' AND NEW."state" = 'instructing') THEN
    RAISE EXCEPTION 'commission_payouts.payouts: instructing_at is written once, on entering instructing'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."abandoned_at" IS DISTINCT FROM OLD."abandoned_at" AND NOT (
       OLD."abandoned_at" IS NULL AND NEW."abandoned_at" IS NOT NULL
       AND OLD."state" = 'instructing' AND NEW."state" = 'instructing') THEN
    RAISE EXCEPTION 'commission_payouts.payouts: abandoned_at is written once, while instructing'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."state" <> OLD."state" AND NEW."version" <= OLD."version" THEN
    RAISE EXCEPTION 'commission_payouts.payouts: a change of state raises the version'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;

CREATE OR REPLACE FUNCTION "commission_payouts"."payouts_guard_insert"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW."state" NOT IN ('pending', 'awaiting-approval', 'instructing', 'settled-by-netting')
     OR NEW."approved_by" IS NOT NULL OR NEW."approved_at" IS NOT NULL
     OR NEW."approved_transfer_minor" IS NOT NULL OR NEW."transfer_execution_id" IS NOT NULL
     OR NEW."outcome_code" IS NOT NULL OR NEW."abandoned_at" IS NOT NULL THEN
    RAISE EXCEPTION 'commission_payouts.payouts: a payout starts in a state with nothing earned yet'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;

ALTER TABLE "commission_payouts"."payouts"
  DROP CONSTRAINT "payouts_above_limit_reason_check",
  DROP CONSTRAINT "payouts_split_check",
  DROP CONSTRAINT "payouts_approval_check",
  DROP CONSTRAINT "payouts_minimum_check",
  DROP CONSTRAINT "payouts_approval_reason_check",
  DROP CONSTRAINT "payouts_state_check",
  DROP COLUMN "above_limit_reason",
  DROP COLUMN "limit_minor",
  DROP COLUMN "split_total_minor",
  DROP COLUMN "part_count",
  DROP COLUMN "part_no",
  DROP COLUMN "split_id",
  ADD CONSTRAINT "payouts_state_check" CHECK ("state" IN
    ('pending', 'awaiting-approval', 'approved', 'instructing', 'instructed', 'paid', 'failed',
     'not-sent', 'voided', 'settled-by-netting')),
  ADD CONSTRAINT "payouts_approval_reason_check" CHECK (
    ("approval_mode" = 'MANUAL') = ("approval_reason" IS NOT NULL)
    AND ("approval_reason" IS NULL OR "approval_reason" IN ('first-payout', 'terms'))),
  ADD CONSTRAINT "payouts_minimum_check" CHECK (
    "minimum_minor" >= 1
    AND (("transfer_minor" = 0 AND "netted_minor" > 0) OR "transfer_minor" >= "minimum_minor")),
  ADD CONSTRAINT "payouts_approval_check" CHECK (
    (("approved_by" IS NULL) = ("approved_at" IS NULL))
    AND (("approved_by" IS NULL) = ("approved_transfer_minor" IS NULL))
    AND ("approved_by" IS NULL OR "approval_mode" = 'MANUAL')
    AND ("approved_transfer_minor" IS NULL OR "approved_transfer_minor" = "transfer_minor")
    AND ("state" <> 'awaiting-approval' OR "approved_by" IS NULL)
    AND ("approval_mode" = 'AUTO' OR "state" IN ('awaiting-approval', 'voided')
         OR "approved_by" IS NOT NULL)
    AND ("state" NOT IN ('approved', 'awaiting-approval') OR "approval_mode" = 'MANUAL')
    AND ("state" NOT IN ('pending', 'settled-by-netting') OR "approval_mode" = 'AUTO'));
COMMIT;
