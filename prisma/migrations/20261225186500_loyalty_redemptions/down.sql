-- Reverses 20261225186500_loyalty_redemptions.
SET lock_timeout = '5s';

BEGIN;
-- Before the check, so that nothing is redeemed between the check and the change.
LOCK TABLE "loyalty"."accounts", "loyalty"."redemptions" IN ACCESS EXCLUSIVE MODE;

-- Refuses once a buyer turned points into a reward: the entries would lose where they went.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "loyalty"."redemptions") THEN
    RAISE EXCEPTION 'loyalty holds redemptions of points: cannot go down';
  END IF;
END $$;

REVOKE ALL ON TABLE "loyalty"."outbox" FROM "mondapac_app";
REVOKE ALL ON TABLE "loyalty"."redemption_switches" FROM "mondapac_app";
REVOKE ALL ON TABLE "loyalty"."redemptions" FROM "mondapac_app";

DROP TRIGGER "point_entries_redemption" ON "loyalty"."point_entries";
ALTER TABLE "loyalty"."point_entries"
  DROP CONSTRAINT "point_entries_market_id_redemption_id_account_id_fkey",
  DROP CONSTRAINT "point_entries_source_check";
ALTER TABLE "loyalty"."point_entries" DROP COLUMN "redemption_id";
ALTER TABLE "loyalty"."point_entries"
  ADD CONSTRAINT "point_entries_source_check" CHECK (
    ("source_kind" = 'SELLER_ORDER' AND "kind" IN ('PENDING', 'FINAL', 'REVERSAL')
      AND "seller_order_id" IS NOT NULL AND "source_id" = "seller_order_id"
      AND "order_id" IS NOT NULL AND "program_version" IS NOT NULL AND "rate" IS NOT NULL
      AND ("plan_id" IS NULL) = ("plan_key" IS NULL)
      AND (("kind" = 'REVERSAL') = ("source_step" > 0)) AND "source_step" >= 0)
    OR ("source_kind" = 'ACCOUNT' AND "kind" NOT IN ('PENDING', 'FINAL', 'REVERSAL')
      AND "source_id" = "account_id" AND "source_step" = "seq"
      AND "seller_order_id" IS NULL AND "order_id" IS NULL AND "program_version" IS NULL
      AND "plan_id" IS NULL AND "plan_key" IS NULL AND "rate" IS NULL));

DROP TABLE "loyalty"."outbox";
DROP TABLE "loyalty"."redemption_switches";
DROP TABLE "loyalty"."redemptions";
DROP FUNCTION "loyalty"."check_redemption"();
DROP FUNCTION "loyalty"."guard_redemption_update"();
COMMIT;
