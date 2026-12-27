-- Reverses 20261225190200_payout_postings. The postings of a payout's own states can be worked out
-- again from `payouts`; a late transfer is stored nowhere else in this schema, so with one stored
-- this refuses to run: the seller's debt would be forgotten.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

LOCK TABLE "commission_payouts"."payouts", "commission_payouts"."payout_postings" IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "commission_payouts"."payout_postings"
              WHERE "kind" IN ('transfer-after-abandon', 'late-transfer-returned')) THEN
    RAISE EXCEPTION 'a late transfer is posted: this migration cannot be reversed';
  END IF;
END; $$;

DROP TRIGGER "payouts_write_posting_update" ON "commission_payouts"."payouts";
DROP TRIGGER "payouts_write_posting_insert" ON "commission_payouts"."payouts";
DROP FUNCTION "commission_payouts"."payouts_write_posting"();
DROP TABLE "commission_payouts"."payout_postings";
DROP FUNCTION "commission_payouts"."payout_postings_guard_insert"();
COMMIT;
