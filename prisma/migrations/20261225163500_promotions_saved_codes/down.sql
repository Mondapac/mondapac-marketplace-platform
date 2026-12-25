-- Reverses 20261225163500_promotions_saved_codes.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- Refuses while a code is tied to an account: without the row anybody could use it.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "promotions"."promotion_saved_codes" WHERE "exclusive") THEN
    RAISE EXCEPTION 'promotions holds codes tied to an account: cannot go down';
  END IF;
END $$;

DROP TABLE "promotions"."promotion_saved_codes";
DROP FUNCTION "promotions"."guard_saved_code"();
