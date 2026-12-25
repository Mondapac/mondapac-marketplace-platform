-- The friends one buyer brought are compared with each other too
-- (FE-20261225-referral-compare-referred-accounts): four more reasons to hold a referral for a
-- person. Additive: the version before this one never writes them.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "promotions"."referrals"
  DROP CONSTRAINT "referrals_hold_check",
  DROP CONSTRAINT "referrals_check_reasons_check";
ALTER TABLE "promotions"."referrals"
  ADD CONSTRAINT "referrals_hold_check" CHECK (
    ("held_at" IS NOT NULL) = (cardinality("hold_reasons") > 0)
    AND ("status" <> 'HELD' OR "held_at" IS NOT NULL)
    AND ("status" NOT IN ('PENDING', 'WAITING', 'EXPIRED') OR "held_at" IS NULL)
    AND array_position("hold_reasons", NULL) IS NULL
    AND "hold_reasons" <@ ARRAY['SAME_ADDRESS', 'SAME_PHONE', 'ADDRESS_UNKNOWN', 'PHONE_UNKNOWN', 'CARD_UNKNOWN', 'BUDGET_USED', 'REWARD_UNAVAILABLE', 'FRIENDS_SAME_ADDRESS', 'FRIENDS_SAME_PHONE', 'FRIENDS_SAME_CARD', 'FRIENDS_NOT_COMPARED']::TEXT[]),
  ADD CONSTRAINT "referrals_check_reasons_check" CHECK (
    ("checked_at" IS NULL OR "held_at" IS NOT NULL)
    AND ("checked_at" IS NOT NULL OR cardinality("check_reasons") = 0)
    AND array_position("check_reasons", NULL) IS NULL
    AND "check_reasons" <@ ARRAY['SAME_ADDRESS', 'SAME_PHONE', 'ADDRESS_UNKNOWN', 'PHONE_UNKNOWN', 'CARD_UNKNOWN', 'BUDGET_USED', 'REWARD_UNAVAILABLE', 'SAME_CARD', 'OTHER_SOURCE', 'ORDER_RETURNED', 'ORDER_ON_HOLD', 'ORDER_DISPUTED', 'CAP_REACHED', 'NOT_PAYABLE', 'FRIENDS_SAME_ADDRESS', 'FRIENDS_SAME_PHONE', 'FRIENDS_SAME_CARD', 'FRIENDS_NOT_COMPARED']::TEXT[]);
