-- Reverses 20261225192100_ordering_adjustment_notes. Refused once a refund has a task: its note was issued,
-- and its number may never be given twice, or it is still owed and nothing would write it again.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
LOCK TABLE "ordering"."adjustment_note_tasks", "ordering"."adjustment_notes" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "ordering"."adjustment_note_tasks")
    OR EXISTS (SELECT 1 FROM "ordering"."adjustment_notes") THEN
    RAISE EXCEPTION 'ordering.adjustment_note_tasks: a note was issued or is owed; this migration cannot be reversed';
  END IF;
END; $$;

CREATE OR REPLACE FUNCTION "ordering"."invoice_number_is_used"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "ordering"."invoices" AS i
    WHERE i."market_id" = NEW."market_id" AND i."seller_id" = NEW."seller_id"
      AND i."series" = NEW."series" AND i."sequence_number" = NEW."last_number") THEN
    RAISE EXCEPTION 'ordering.invoice_sequences: a number without its document'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NULL;
END; $$;

ALTER TABLE "ordering"."invoice_sequences" DROP CONSTRAINT "invoice_sequences_series_check";
ALTER TABLE "ordering"."invoice_sequences"
  ADD CONSTRAINT "invoice_sequences_series_check" CHECK ("series" IN ('invoice'));

DROP TABLE "ordering"."adjustment_note_lines";
DROP TABLE "ordering"."adjustment_notes";
DROP TABLE "ordering"."adjustment_note_tasks";
DROP FUNCTION "ordering"."adjustment_note_matches"();
DROP FUNCTION "ordering"."guard_adjustment_note_task"();

COMMIT;
