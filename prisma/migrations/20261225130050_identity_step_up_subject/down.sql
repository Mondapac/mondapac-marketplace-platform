-- Reverses 20261225130050_identity_step_up_subject. A proof given for one subject must not turn into a
-- proof of the whole action when its subject is dropped, so those rows go first (the admin gives a new
-- code; a proof lives five minutes).
SET lock_timeout = '5s';

LOCK TABLE "identity"."step_up_proofs" IN ACCESS EXCLUSIVE MODE;
DELETE FROM "identity"."step_up_proofs" WHERE "subject" IS NOT NULL;
ALTER TABLE "identity"."step_up_proofs" DROP CONSTRAINT "step_up_proofs_subject_check";
ALTER TABLE "identity"."step_up_proofs" DROP COLUMN "subject";
