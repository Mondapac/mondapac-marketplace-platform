-- Reverses 20261225194200_commission_category_moves. Refused while a seller who was told of a change waits
-- for its start: the release before would charge the higher commission at once.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
LOCK TABLE "commission_payouts"."offer_categories", "commission_payouts"."category_moves"
  IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "commission_payouts"."category_moves"
    WHERE "cancelled_at" IS NULL AND "starts_at" > now()) THEN
    RAISE EXCEPTION 'a seller was told of a commission that has not started: cannot go down';
  END IF;
END $$;

REVOKE ALL ON TABLE "commission_payouts"."offer_categories" FROM "mondapac_app";
REVOKE ALL ON TABLE "commission_payouts"."category_moves" FROM "mondapac_app";
DROP TABLE "commission_payouts"."offer_categories";
DROP TABLE "commission_payouts"."category_moves";
DROP FUNCTION "commission_payouts"."guard_category_move"();
COMMIT;
