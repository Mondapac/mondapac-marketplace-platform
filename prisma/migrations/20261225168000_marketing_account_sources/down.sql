-- Reverses 20261225168000_marketing_account_sources. The referrals and the shops' attributions stay
-- where they were in "promotions" and "customers"; the sources claimed from them are lost and can be
-- copied again. A referral refused as OTHER_SOURCE is decided and never changes, so its row keeps
-- the reason: the older CHECK then guards new rows only (it is validated when there is none).
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "promotions"."referrals"
  DROP CONSTRAINT "referrals_reject_reason_check",
  ADD CONSTRAINT "referrals_reject_reason_check" CHECK (
    ("status" = 'REJECTED') = ("reject_reason" IS NOT NULL)
    AND ("reject_reason" IS NULL OR "reject_reason" IN ('SAME_HOUSEHOLD', 'SAME_PAYMENT', 'CAP_REACHED', 'BUDGET_EXHAUSTED'))) NOT VALID;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "promotions"."referrals" WHERE "reject_reason" = 'OTHER_SOURCE') THEN
    ALTER TABLE "promotions"."referrals" VALIDATE CONSTRAINT "referrals_reject_reason_check";
  END IF;
END
$$;

REVOKE ALL ON TABLE "marketing"."seller_sources" FROM "mondapac_app";
REVOKE ALL ON TABLE "marketing"."account_sources" FROM "mondapac_app";
DROP TABLE "marketing"."seller_sources";
DROP TABLE "marketing"."account_sources";
