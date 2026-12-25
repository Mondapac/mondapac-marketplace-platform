-- Reverses 20261225178070_promotions_referral_friends_compared. What two friends share is kept as the
-- reason of the same kind the version before this one knows; a shared card between friends, which is
-- a doubt and no block, and friends not compared, as a card that could not be compared.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "promotions"."referrals" DISABLE TRIGGER "referrals_transition";
ALTER TABLE "promotions"."referrals"
  DROP CONSTRAINT "referrals_hold_check",
  DROP CONSTRAINT "referrals_check_reasons_check";
UPDATE "promotions"."referrals" SET
  "hold_reasons" = ARRAY(SELECT DISTINCT CASE one WHEN 'FRIENDS_SAME_ADDRESS' THEN 'SAME_ADDRESS' WHEN 'FRIENDS_SAME_PHONE' THEN 'SAME_PHONE' WHEN 'FRIENDS_SAME_CARD' THEN 'CARD_UNKNOWN' WHEN 'FRIENDS_NOT_COMPARED' THEN 'CARD_UNKNOWN' ELSE one END FROM unnest("hold_reasons") AS one),
  "check_reasons" = ARRAY(SELECT DISTINCT CASE one WHEN 'FRIENDS_SAME_ADDRESS' THEN 'SAME_ADDRESS' WHEN 'FRIENDS_SAME_PHONE' THEN 'SAME_PHONE' WHEN 'FRIENDS_SAME_CARD' THEN 'CARD_UNKNOWN' WHEN 'FRIENDS_NOT_COMPARED' THEN 'CARD_UNKNOWN' ELSE one END FROM unnest("check_reasons") AS one)
  WHERE ("hold_reasons" || "check_reasons") && ARRAY['FRIENDS_SAME_ADDRESS', 'FRIENDS_SAME_PHONE', 'FRIENDS_SAME_CARD', 'FRIENDS_NOT_COMPARED']::TEXT[];
ALTER TABLE "promotions"."referrals" ENABLE TRIGGER "referrals_transition";
ALTER TABLE "promotions"."referrals"
  ADD CONSTRAINT "referrals_hold_check" CHECK (
    ("held_at" IS NOT NULL) = (cardinality("hold_reasons") > 0)
    AND ("status" <> 'HELD' OR "held_at" IS NOT NULL)
    AND ("status" NOT IN ('PENDING', 'WAITING', 'EXPIRED') OR "held_at" IS NULL)
    AND array_position("hold_reasons", NULL) IS NULL
    AND "hold_reasons" <@ ARRAY['SAME_ADDRESS', 'SAME_PHONE', 'ADDRESS_UNKNOWN', 'PHONE_UNKNOWN', 'CARD_UNKNOWN', 'BUDGET_USED', 'REWARD_UNAVAILABLE']::TEXT[]),
  ADD CONSTRAINT "referrals_check_reasons_check" CHECK (
    ("checked_at" IS NULL OR "held_at" IS NOT NULL)
    AND ("checked_at" IS NOT NULL OR cardinality("check_reasons") = 0)
    AND array_position("check_reasons", NULL) IS NULL
    AND "check_reasons" <@ ARRAY['SAME_ADDRESS', 'SAME_PHONE', 'ADDRESS_UNKNOWN', 'PHONE_UNKNOWN', 'CARD_UNKNOWN', 'BUDGET_USED', 'REWARD_UNAVAILABLE', 'SAME_CARD', 'OTHER_SOURCE', 'ORDER_RETURNED', 'ORDER_ON_HOLD', 'ORDER_DISPUTED', 'CAP_REACHED', 'NOT_PAYABLE']::TEXT[]);
