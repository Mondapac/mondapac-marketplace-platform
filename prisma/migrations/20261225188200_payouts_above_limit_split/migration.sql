-- Payouts above the limit of one transfer (accounting 0.4; docs/design/domain/commission-payouts.md
-- 4.13). A seller owed more than the Market's limit per transfer is paid in parts: several payouts
-- that share a split id, one admin approval for their total, paid one after the other. A single
-- seller order above the limit is not cut: the admin permits that one transfer with a reason, and
-- payments keeps the permit (payments.transfer_permits).
-- One transaction, short locks: the new columns are empty on every stored row, so the checks are
-- added NOT VALID and the next migration (20261225188210) validates them.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- AlterTable
ALTER TABLE "commission_payouts"."payouts"
  ADD COLUMN "split_id" UUID,
  ADD COLUMN "part_no" SMALLINT,
  ADD COLUMN "part_count" SMALLINT,
  ADD COLUMN "split_total_minor" BIGINT,
  ADD COLUMN "limit_minor" BIGINT,
  ADD COLUMN "above_limit_reason" TEXT,
  DROP CONSTRAINT "payouts_state_check",
  DROP CONSTRAINT "payouts_approval_reason_check",
  DROP CONSTRAINT "payouts_minimum_check",
  DROP CONSTRAINT "payouts_approval_check",
  -- `queued`: a later part of a split, waiting for the part before it to be paid.
  ADD CONSTRAINT "payouts_state_check" CHECK ("state" IN
    ('pending', 'awaiting-approval', 'queued', 'approved', 'instructing', 'instructed', 'paid',
     'failed', 'not-sent', 'voided', 'settled-by-netting')) NOT VALID,
  -- `above-limit`: more money than one transfer may carry, or what is left of such a payout.
  ADD CONSTRAINT "payouts_approval_reason_check" CHECK (
    ("approval_mode" = 'MANUAL') = ("approval_reason" IS NOT NULL)
    AND ("approval_reason" IS NULL
         OR "approval_reason" IN ('first-payout', 'terms', 'above-limit'))) NOT VALID,
  -- The minimum is a rule for what the seller gets at once: of a split, the total.
  ADD CONSTRAINT "payouts_minimum_check" CHECK (
    "minimum_minor" >= 1
    AND (("transfer_minor" = 0 AND "netted_minor" > 0)
         OR COALESCE("split_total_minor", "transfer_minor") >= "minimum_minor")) NOT VALID,
  -- As before, and a queued part may wait with or without its approval.
  ADD CONSTRAINT "payouts_approval_check" CHECK (
    (("approved_by" IS NULL) = ("approved_at" IS NULL))
    AND (("approved_by" IS NULL) = ("approved_transfer_minor" IS NULL))
    AND ("approved_by" IS NULL OR "approval_mode" = 'MANUAL')
    AND ("approved_transfer_minor" IS NULL OR "approved_transfer_minor" = "transfer_minor")
    AND ("state" <> 'awaiting-approval' OR "approved_by" IS NULL)
    AND ("approval_mode" = 'AUTO' OR "state" IN ('awaiting-approval', 'queued', 'voided')
         OR "approved_by" IS NOT NULL)
    AND ("state" NOT IN ('approved', 'awaiting-approval', 'queued') OR "approval_mode" = 'MANUAL')
    AND ("state" NOT IN ('pending', 'settled-by-netting') OR "approval_mode" = 'AUTO')) NOT VALID,
  -- The split columns come together. Only a split has a queued part or a reason above the limit;
  -- its parts always wait for an admin, and what the seller owes is taken from the first one.
  ADD CONSTRAINT "payouts_split_check" CHECK (
    num_nonnulls("split_id", "part_no", "part_count", "split_total_minor", "limit_minor") IN (0, 5)
    AND ("split_id" IS NOT NULL OR ("state" <> 'queued' AND "above_limit_reason" IS NULL))
    AND ("split_id" IS NULL OR (
      "approval_mode" = 'MANUAL'
      AND "part_no" BETWEEN 1 AND "part_count"
      AND "limit_minor" >= 1 AND "split_total_minor" > "limit_minor" AND "transfer_minor" >= 1
      AND ("part_no" = 1 OR "netted_minor" = 0)
      AND ("state" <> 'queued' OR "part_no" > 1)
      AND ("state" <> 'awaiting-approval' OR "part_no" = 1)))) NOT VALID,
  -- An approved part above the limit always says why, and no other part does.
  ADD CONSTRAINT "payouts_above_limit_reason_check" CHECK (
    ("above_limit_reason" IS NULL
      OR "above_limit_reason" IN ('order-checked', 'buyer-confirmed', 'seller-confirmed'))
    AND ("split_id" IS NULL
      OR ("above_limit_reason" IS NOT NULL)
         = ("approved_by" IS NOT NULL AND "transfer_minor" > "limit_minor"))) NOT VALID;

-- Hand-written partial indexes; few rows ever have a split.
CREATE UNIQUE INDEX "payouts_market_id_split_id_part_no_key"
  ON "commission_payouts"."payouts" ("market_id", "split_id", "part_no")
  WHERE "split_id" IS NOT NULL;
-- One split in progress per seller, also between two parts, when no part is live.
CREATE UNIQUE INDEX "payouts_market_id_seller_id_queued_tail_key"
  ON "commission_payouts"."payouts" ("market_id", "seller_id")
  WHERE "state" = 'queued' AND "part_no" = "part_count";

-- The voided parts, whose keys the reconcile job gives up at payments.
CREATE INDEX "payouts_market_id_voided_parts_idx"
  ON "commission_payouts"."payouts" ("market_id", "state_changed_at", "id")
  WHERE "state" = 'voided' AND "split_id" IS NOT NULL;

-- The guards of 20261029233000, with the queued part, the reason and one split at a time added.
CREATE OR REPLACE FUNCTION "commission_payouts"."payouts_guard_update"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  mutable text[] := ARRAY['state', 'approved_by', 'approved_at', 'approved_transfer_minor',
    'transfer_execution_id', 'outcome_code', 'instructing_at', 'abandoned_at', 'state_changed_at',
    'version', 'above_limit_reason'];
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
    OR (OLD."state" = 'queued' AND NEW."state" IN ('approved', 'voided'))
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
  -- The reason a transfer may go above the limit is part of the approval, in the same statement.
  IF NEW."above_limit_reason" IS DISTINCT FROM OLD."above_limit_reason" AND NOT (
       OLD."above_limit_reason" IS NULL AND OLD."approved_by" IS NULL
       AND NEW."approved_by" IS NOT NULL) THEN
    RAISE EXCEPTION 'commission_payouts.payouts: the reason above the limit is written once, with the approval'
      USING ERRCODE = 'restrict_violation';
  END IF;
  -- A later part starts only when the admin approved the split and the part before it was paid.
  IF OLD."state" = 'queued' AND NEW."state" = 'approved' AND NOT (
       OLD."approved_by" IS NOT NULL AND EXISTS (
         SELECT 1 FROM "commission_payouts"."payouts" p
          WHERE p."market_id" = OLD."market_id" AND p."split_id" = OLD."split_id"
            AND p."part_no" = OLD."part_no" - 1 AND p."state" = 'paid')) THEN
    RAISE EXCEPTION 'commission_payouts.payouts: a part starts after its approval, when the part before it is paid'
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
  IF NEW."state" NOT IN ('pending', 'awaiting-approval', 'queued', 'instructing', 'settled-by-netting')
     OR NEW."approved_by" IS NOT NULL OR NEW."approved_at" IS NOT NULL
     OR NEW."approved_transfer_minor" IS NOT NULL OR NEW."transfer_execution_id" IS NOT NULL
     OR NEW."outcome_code" IS NOT NULL OR NEW."abandoned_at" IS NOT NULL
     OR NEW."above_limit_reason" IS NOT NULL THEN
    RAISE EXCEPTION 'commission_payouts.payouts: a payout starts in a state with nothing earned yet'
      USING ERRCODE = 'restrict_violation';
  END IF;
  -- While parts of a split wait their turn, the seller gets no other payout.
  IF EXISTS (
       SELECT 1 FROM "commission_payouts"."payouts" p
        WHERE p."market_id" = NEW."market_id" AND p."seller_id" = NEW."seller_id"
          AND p."state" = 'queued' AND p."split_id" IS DISTINCT FROM NEW."split_id") THEN
    RAISE EXCEPTION 'commission_payouts.payouts: the seller has a split payout in progress'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;

-- A split is right as a whole, checked at COMMIT: every part is there, they add up to the total the
-- admin approves, they are of one plan, one approval covers all of them, and one part at a time
-- waits or is on its way.
CREATE FUNCTION "commission_payouts"."check_payout_split"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  s record;
BEGIN
  SELECT count(*) AS parts, sum(p."transfer_minor") AS transfers,
         min(p."split_total_minor") AS total, min(p."part_count") AS part_count,
         count(DISTINCT (p."tenant_id", p."seller_id", p."currency", p."part_count",
           p."split_total_minor", p."limit_minor", p."minimum_minor", p."slot_at",
           p."approval_reason", p."created_at")) AS plans,
         count(p."approved_by") AS approved,
         count(DISTINCT (p."approved_by", p."approved_at")) AS approvals,
         count(*) FILTER (WHERE p."state" = 'queued') AS queued,
         count(*) FILTER (WHERE p."state" IN
           ('awaiting-approval', 'approved', 'instructing', 'instructed')) AS open,
         count(*) FILTER (WHERE p."state" IN ('voided', 'not-sent', 'failed')) AS stopped
    INTO s
    FROM "commission_payouts"."payouts" p
   WHERE p."market_id" = NEW."market_id" AND p."split_id" = NEW."split_id";
  IF s.parts <> s.part_count OR s.transfers <> s.total OR s.plans <> 1 THEN
    RAISE EXCEPTION 'commission_payouts.payouts: the parts of a split do not add up'
      USING ERRCODE = 'check_violation';
  END IF;
  IF s.approved NOT IN (0, s.parts) OR s.approvals <> 1 THEN
    RAISE EXCEPTION 'commission_payouts.payouts: one approval covers every part of a split'
      USING ERRCODE = 'check_violation';
  END IF;
  IF s.stopped > 0 AND s.open + s.queued > 0 THEN
    RAISE EXCEPTION 'commission_payouts.payouts: a split that lost a part goes no further'
      USING ERRCODE = 'check_violation';
  END IF;
  IF s.open > 1 OR (s.queued > 0 AND s.open <> 1) THEN
    RAISE EXCEPTION 'commission_payouts.payouts: the parts of a split go one after the other'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END; $$;

CREATE CONSTRAINT TRIGGER "payouts_split" AFTER INSERT OR UPDATE OF "state", "approved_by"
  ON "commission_payouts"."payouts" DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW."split_id" IS NOT NULL)
  EXECUTE FUNCTION "commission_payouts"."check_payout_split"();

-- CreateTable
CREATE TABLE "payments"."transfer_permits" (
    "market_id" VARCHAR(8) NOT NULL,
    "id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "instruction_key" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "limit_minor" BIGINT NOT NULL,
    "reason_code" TEXT NOT NULL,
    "account_ref" TEXT NOT NULL,
    "external_account_hmac" TEXT NOT NULL,
    "granted_by" UUID NOT NULL,
    "granted_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "transfer_permits_pkey" PRIMARY KEY ("market_id","id")
);

-- CreateIndex
CREATE INDEX "transfer_permits_market_id_instruction_key_granted_at_id_idx" ON "payments"."transfer_permits"("market_id", "instruction_key", "granted_at" DESC, "id" DESC);

-- Hand-written: the value checks of transfer_executions, and a permit only for what needs one.
ALTER TABLE "payments"."transfer_permits"
  ADD CONSTRAINT "transfer_permits_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "transfer_permits_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "transfer_permits_instruction_key_check" CHECK ("instruction_key" ~ '^[A-Za-z0-9:_-]{1,128}$'),
  ADD CONSTRAINT "transfer_permits_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "transfer_permits_amount_check" CHECK ("limit_minor" >= 1 AND "amount_minor" > "limit_minor"),
  ADD CONSTRAINT "transfer_permits_reason_code_check" CHECK ("reason_code" IN ('order-checked', 'buyer-confirmed', 'seller-confirmed')),
  ADD CONSTRAINT "transfer_permits_account_ref_check" CHECK ("account_ref" ~ '^acct_[A-Za-z0-9_]{1,200}$'),
  ADD CONSTRAINT "transfer_permits_external_account_hmac_check" CHECK ("external_account_hmac" ~ '^hmac-sha256:k[1-9][0-9]{0,3}:[0-9a-f]{64}$');

-- A permit is a record of what an admin decided: it is written once and stays, for every role.
CREATE FUNCTION "payments"."transfer_permits_reject_mutation"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'payments.transfer_permits: a permit is never changed or removed'
    USING ERRCODE = 'restrict_violation';
END; $$;
CREATE TRIGGER "transfer_permits_no_change" BEFORE UPDATE OR DELETE ON "payments"."transfer_permits"
  FOR EACH ROW EXECUTE FUNCTION "payments"."transfer_permits_reject_mutation"();
CREATE TRIGGER "transfer_permits_no_truncate" BEFORE TRUNCATE ON "payments"."transfer_permits"
  FOR EACH STATEMENT EXECUTE FUNCTION "payments"."transfer_permits_reject_mutation"();

-- Grants: the reason is written with the approval; a permit is only added and read.
GRANT UPDATE ("above_limit_reason") ON TABLE "commission_payouts"."payouts" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "payments"."transfer_permits" TO "mondapac_app";
