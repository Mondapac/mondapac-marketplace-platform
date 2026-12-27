-- Reverses 20261225192400_promotions_person_worth_approvals. It drops an empty table and puts the old CHECK back.
-- By hand: psql --single-transaction, as LOCK TABLE needs a transaction.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- A write takes the promotion, then the lock row, then the entry. A decision reads its entry first, so
-- run this with the API stopped; under traffic it can fail with a deadlock, changes nothing then, and
-- can be run again.
LOCK TABLE "promotions"."promotions" IN ACCESS EXCLUSIVE MODE;
LOCK TABLE "promotions"."promotion_apology_locks" IN ACCESS EXCLUSIVE MODE;
LOCK TABLE "promotions"."promotion_approvals" IN ACCESS EXCLUSIVE MODE;

-- Refuses while there is an entry: without it a waiting promotion could never be
-- decided. Only an entry makes a platform promotion wait, so without entries the old CHECK holds again.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "promotions"."promotion_approvals") THEN
    RAISE EXCEPTION 'promotions holds promotions that waited for a second admin: cannot go down';
  END IF;
END $$;

DROP TABLE "promotions"."promotion_approvals";
DROP FUNCTION "promotions"."guard_promotion_approval"();
ALTER TABLE "promotions"."promotions"
  DROP CONSTRAINT "promotions_review_status_check",
  ADD CONSTRAINT "promotions_review_status_check" CHECK (
    "status" NOT IN ('PENDING_APPROVAL', 'REJECTED') OR "owner_seller_id" IS NOT NULL);
DELETE FROM "promotions"."promotion_apology_locks" WHERE "lock_key" LIKE 'maker:%';
ALTER TABLE "promotions"."promotion_apology_locks"
  DROP CONSTRAINT "promotion_apology_locks_lock_key_check",
  ADD CONSTRAINT "promotion_apology_locks_lock_key_check" CHECK ("lock_key" ~ '^(order:[0-9a-f-]{36}|(month|customer):[0-9a-f-]{36}:[0-9]{4}-[0-9]{2})$');
