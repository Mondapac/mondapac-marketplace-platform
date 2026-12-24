-- A step-up proof can name the one subject it was given for (certificates PR 0.0). Expand only: one
-- nullable column without a default, so every proof that exists stays what it is, a proof without a
-- subject. The primary key does not change: a session holds one proof per action, and a release that
-- still runs the old code keeps writing through it. The CHECK reads the table once; it holds at most
-- the proofs of live sessions.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- AlterTable
ALTER TABLE "identity"."step_up_proofs" ADD COLUMN     "subject" TEXT;

-- Hand-written: the same rule as STEP_UP_SUBJECT in identity's domain. An opaque name, never free text.
ALTER TABLE "identity"."step_up_proofs"
  ADD CONSTRAINT "step_up_proofs_subject_check" CHECK ("subject" ~ '^[a-z0-9][a-z0-9._:-]{0,127}$');
