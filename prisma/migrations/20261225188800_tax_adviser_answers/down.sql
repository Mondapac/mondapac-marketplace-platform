-- Reverses 20261225188800_tax_adviser_answers. Refused once an answer was recorded: it is the proof the
-- platform acted on, and the release before would open its gates on `promotions.gstRulingConfirmed`
-- alone. Until then only prepared answers and their letters are lost (the encrypted objects stay under
-- the prefix tax/adviser-letters/, unreadable without their rows: delete it).
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
LOCK TABLE "tax"."adviser_answers" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "tax"."adviser_answers" WHERE "status" <> 'draft') THEN
    RAISE EXCEPTION 'tax.adviser_answers: an answer was recorded; this migration cannot be reversed';
  END IF;
END; $$;

DROP TABLE "tax"."adviser_answers";
DROP TABLE "tax"."adviser_letters";
DROP FUNCTION "tax"."guard_adviser_answer"();
DROP FUNCTION "tax"."guard_adviser_letter"();

COMMIT;
