-- Accounting PR 2.6: an admin takes back a wrong credit that an admin gave, up to what is not spent.
-- The request is a row of `credit_settlement_requests` with kind `take-back`, so the second admin, the
-- total of the admin's day, the one pending request per wallet and the expiry are those of a
-- settlement. The next migration ties it to its journal; it is apart because one locks
-- `admin_credit_requests` (the foreign key) and the other `journals`, which giving credit takes in
-- both orders.
-- Every existing row is a settlement, which the default says; a node of the release before goes on
-- writing settlements. The table holds a handful of rows, so a plain ADD holds its lock for a moment.
-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- AlterTable
ALTER TABLE "wallet"."credit_settlement_requests"
  ADD COLUMN "credit_request_id" UUID,
  ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'settle',
  ADD COLUMN "take_back_reason" TEXT,
  ALTER COLUMN "ticket_ref" DROP NOT NULL;

ALTER TABLE "wallet"."credit_settlement_requests"
  ADD CONSTRAINT "credit_settlement_requests_kind_check" CHECK ("kind" IN ('settle', 'take-back')),
  -- A take-back names its credit and its reason and is promotional credit only; a settlement has
  -- neither, and always its ticket. Every part is true or false, never null.
  ADD CONSTRAINT "credit_settlement_requests_take_back_check" CHECK (
    ("kind" = 'take-back') = ("credit_request_id" IS NOT NULL)
    AND ("kind" = 'take-back') = ("take_back_reason" IS NOT NULL)
    AND ("kind" = 'take-back' OR "ticket_ref" IS NOT NULL)
    AND ("kind" = 'settle' OR ("promo_minor" > 0 AND "refund_minor" = 0))),
  ADD CONSTRAINT "credit_settlement_requests_take_back_reason_check" CHECK ("take_back_reason" IS NULL OR "take_back_reason" IN ('wrong-customer', 'wrong-amount', 'duplicate', 'not-justified', 'misuse')),
  -- The agreement and the payment outside the wallet are of a settlement only.
  ADD CONSTRAINT "credit_settlement_requests_take_back_reject_check" CHECK ("kind" = 'settle' OR "decision_reason_code" IS NULL OR "decision_reason_code" IN ('wrong-details', 'duplicate', 'policy'));

-- CreateIndex
-- Hand-written: partial, the take-backs only (what was taken back of a credit).
CREATE INDEX "credit_settlement_requests_market_id_credit_request_id_idx" ON "wallet"."credit_settlement_requests"("market_id", "credit_request_id") WHERE "credit_request_id" IS NOT NULL;

-- AddForeignKey
ALTER TABLE "wallet"."credit_settlement_requests" ADD CONSTRAINT "credit_settlement_requests_market_id_credit_request_id_fkey" FOREIGN KEY ("market_id", "credit_request_id") REFERENCES "wallet"."admin_credit_requests"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
