-- The documents of refunds of invoiced sales (ADR-0073, note of 27 Dec 2026; tax section PR 3.2): three new
-- tables and a second number series per seller. Nothing existing is backfilled. The node of the release
-- before knows none of them: it goes on issuing invoices, and the series it uses is unchanged. Nothing is
-- written before the seller order of a refund has an invoice task, and no note is issued until the tax
-- adviser's topic `adjustment-document` is open. The foreign keys lock the tables they refer to against
-- writes for a moment only: the new tables are empty.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;

-- CreateTable
CREATE TABLE "ordering"."adjustment_note_tasks" (
    "refund_id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_order_id" UUID NOT NULL,
    "state" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "adjustment_note_tasks_pkey" PRIMARY KEY ("refund_id")
);

-- CreateTable
CREATE TABLE "ordering"."adjustment_notes" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "invoice_id" UUID NOT NULL,
    "refund_id" UUID NOT NULL,
    "seller_order_id" UUID NOT NULL,
    "seller_id" UUID NOT NULL,
    "series" TEXT NOT NULL,
    "sequence_number" BIGINT NOT NULL,
    "document_number" TEXT NOT NULL,
    "issued_at" TIMESTAMPTZ(6) NOT NULL,
    "issued_on" DATE NOT NULL,
    "issue_zone" TEXT NOT NULL,
    "gross_amount" BIGINT NOT NULL,
    "tax_amount" BIGINT NOT NULL,
    "platform_paid_amount" BIGINT NOT NULL,
    "delivery_amount" BIGINT NOT NULL,

    CONSTRAINT "adjustment_notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ordering"."adjustment_note_lines" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "note_id" UUID NOT NULL,
    "refund_id" UUID NOT NULL,
    "order_line_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "gross_amount" BIGINT NOT NULL,
    "tax_amount" BIGINT NOT NULL,
    "platform_paid_amount" BIGINT NOT NULL,

    CONSTRAINT "adjustment_note_lines_pkey" PRIMARY KEY ("market_id","note_id","order_line_id")
);

-- CreateIndex
CREATE INDEX "adjustment_note_tasks_market_id_seller_order_id_idx" ON "ordering"."adjustment_note_tasks"("market_id", "seller_order_id");

-- CreateIndex
CREATE UNIQUE INDEX "adjustment_note_tasks_market_id_refund_id_seller_order_id_key" ON "ordering"."adjustment_note_tasks"("market_id", "refund_id", "seller_order_id");

-- CreateIndex
CREATE INDEX "adjustment_notes_market_id_invoice_id_idx" ON "ordering"."adjustment_notes"("market_id", "invoice_id");

-- CreateIndex
CREATE UNIQUE INDEX "adjustment_notes_market_id_seller_id_series_sequence_number_key" ON "ordering"."adjustment_notes"("market_id", "seller_id", "series", "sequence_number");

-- CreateIndex
CREATE UNIQUE INDEX "adjustment_notes_market_id_refund_id_seller_order_id_key" ON "ordering"."adjustment_notes"("market_id", "refund_id", "seller_order_id");

-- CreateIndex
CREATE UNIQUE INDEX "adjustment_notes_market_id_id_refund_id_key" ON "ordering"."adjustment_notes"("market_id", "id", "refund_id");

-- CreateIndex
CREATE INDEX "adjustment_note_lines_market_id_order_line_id_idx" ON "ordering"."adjustment_note_lines"("market_id", "order_line_id");

-- AddForeignKey
ALTER TABLE "ordering"."adjustment_note_tasks" ADD CONSTRAINT "adjustment_note_tasks_market_id_refund_id_seller_order_id_fkey" FOREIGN KEY ("market_id", "refund_id", "seller_order_id") REFERENCES "ordering"."refunds"("market_id", "id", "seller_order_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ordering"."adjustment_notes" ADD CONSTRAINT "adjustment_notes_market_id_invoice_id_seller_order_id_fkey" FOREIGN KEY ("market_id", "invoice_id", "seller_order_id") REFERENCES "ordering"."invoices"("market_id", "id", "seller_order_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ordering"."adjustment_notes" ADD CONSTRAINT "adjustment_notes_market_id_refund_id_seller_order_id_fkey" FOREIGN KEY ("market_id", "refund_id", "seller_order_id") REFERENCES "ordering"."refunds"("market_id", "id", "seller_order_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ordering"."adjustment_note_lines" ADD CONSTRAINT "adjustment_note_lines_market_id_note_id_refund_id_fkey" FOREIGN KEY ("market_id", "note_id", "refund_id") REFERENCES "ordering"."adjustment_notes"("market_id", "id", "refund_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ordering"."adjustment_note_lines" ADD CONSTRAINT "adjustment_note_lines_market_id_refund_id_order_line_id_fkey" FOREIGN KEY ("market_id", "refund_id", "order_line_id") REFERENCES "ordering"."refund_lines"("market_id", "refund_id", "order_line_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ordering"."adjustment_note_lines" ADD CONSTRAINT "adjustment_note_lines_market_id_order_line_id_fkey" FOREIGN KEY ("market_id", "order_line_id") REFERENCES "ordering"."invoice_lines"("market_id", "order_line_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written: CHECKs.
ALTER TABLE "ordering"."adjustment_note_tasks"
  ADD CONSTRAINT "adjustment_note_tasks_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "adjustment_note_tasks_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "adjustment_note_tasks_state_check" CHECK ("state" IN ('pending', 'issued', 'not-needed')),
  ADD CONSTRAINT "adjustment_note_tasks_attempts_check" CHECK ("attempts" >= 0);

ALTER TABLE "ordering"."adjustment_notes"
  ADD CONSTRAINT "adjustment_notes_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "adjustment_notes_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "adjustment_notes_document_number_check" CHECK (
    "series" = 'adjustment' AND "sequence_number" >= 1
    AND "document_number" = 'ADJ-' || CASE WHEN "sequence_number" < 1000000
      THEN lpad("sequence_number"::text, 6, '0') ELSE "sequence_number"::text END),
  ADD CONSTRAINT "adjustment_notes_issue_zone_check" CHECK (char_length("issue_zone") BETWEEN 1 AND 64),
  ADD CONSTRAINT "adjustment_notes_amounts_check" CHECK (
    "gross_amount" >= 0 AND "tax_amount" BETWEEN 0 AND "gross_amount"
    AND "platform_paid_amount" BETWEEN 0 AND "gross_amount" AND "delivery_amount" >= 0);

ALTER TABLE "ordering"."adjustment_note_lines"
  ADD CONSTRAINT "adjustment_note_lines_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "adjustment_note_lines_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "adjustment_note_lines_amounts_check" CHECK (
    "quantity" >= 1 AND "gross_amount" >= 0 AND "tax_amount" BETWEEN 0 AND "gross_amount"
    AND "platform_paid_amount" BETWEEN 0 AND "gross_amount");

-- The second series of a seller. The table is small or empty, and every row already passes.
ALTER TABLE "ordering"."invoice_sequences" DROP CONSTRAINT "invoice_sequences_series_check";
ALTER TABLE "ordering"."invoice_sequences"
  ADD CONSTRAINT "invoice_sequences_series_check" CHECK ("series" IN ('invoice', 'adjustment'));

-- Hand-written: the worker's read of the open tasks (Prisma does not model a partial index).
CREATE INDEX "adjustment_note_tasks_pending_idx"
  ON "ordering"."adjustment_note_tasks" ("market_id", "next_attempt_at", "refund_id")
  WHERE "state" = 'pending';

-- Hand-written guards (SECURITY INVOKER, a fixed search_path, schema-qualified names). They hold for
-- every role, the owner included. The functions of 20261225192000 that name no table are used again.
CREATE TRIGGER "adjustment_notes_immutable" BEFORE UPDATE OR DELETE ON "ordering"."adjustment_notes"
  FOR EACH ROW EXECUTE FUNCTION "ordering"."reject_invoice_change"();
CREATE TRIGGER "adjustment_notes_no_truncate" BEFORE TRUNCATE ON "ordering"."adjustment_notes"
  FOR EACH STATEMENT EXECUTE FUNCTION "ordering"."reject_invoice_change"();
CREATE TRIGGER "adjustment_note_lines_immutable" BEFORE UPDATE OR DELETE ON "ordering"."adjustment_note_lines"
  FOR EACH ROW EXECUTE FUNCTION "ordering"."reject_invoice_change"();
CREATE TRIGGER "adjustment_note_lines_no_truncate" BEFORE TRUNCATE ON "ordering"."adjustment_note_lines"
  FOR EACH STATEMENT EXECUTE FUNCTION "ordering"."reject_invoice_change"();
CREATE TRIGGER "adjustment_notes_number_guard" BEFORE INSERT ON "ordering"."adjustment_notes"
  FOR EACH ROW EXECUTE FUNCTION "ordering"."guard_invoice_number"();

-- At commit every number that was taken has its document, in the table of its series.
CREATE OR REPLACE FUNCTION "ordering"."invoice_number_is_used"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "ordering"."invoices" AS i
    WHERE i."market_id" = NEW."market_id" AND i."seller_id" = NEW."seller_id"
      AND i."series" = NEW."series" AND i."sequence_number" = NEW."last_number")
    AND NOT EXISTS (
    SELECT 1 FROM "ordering"."adjustment_notes" AS n
    WHERE n."market_id" = NEW."market_id" AND n."seller_id" = NEW."seller_id"
      AND n."series" = NEW."series" AND n."sequence_number" = NEW."last_number") THEN
    RAISE EXCEPTION 'ordering.invoice_sequences: a number without its document'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NULL;
END; $$;

-- At commit a note belongs to its invoice's seller, holds exactly the lines and the delivery of its
-- succeeded refund, adds up, and
-- the notes of an invoice never take back more than the invoice holds. A plain invoice has no tax, so
-- its notes have none either.
CREATE FUNCTION "ordering"."adjustment_note_matches"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  note UUID;
BEGIN
  IF TG_TABLE_NAME = 'adjustment_notes' THEN note := NEW."id"; ELSE note := NEW."note_id"; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "ordering"."adjustment_notes" AS n
    JOIN "ordering"."invoices" AS i
      ON i."market_id" = n."market_id" AND i."id" = n."invoice_id" AND i."seller_id" = n."seller_id"
    JOIN "ordering"."adjustment_note_lines" AS l
      ON l."market_id" = n."market_id" AND l."note_id" = n."id"
    JOIN "ordering"."refund_lines" AS r
      ON r."market_id" = l."market_id" AND r."refund_id" = l."refund_id"
      AND r."order_line_id" = l."order_line_id" AND r."quantity" = l."quantity"
      AND r."tax_amount" = l."tax_amount"
      AND r."gross_amount" = l."gross_amount" - l."platform_paid_amount"
    JOIN "ordering"."refunds" AS f
      ON f."market_id" = n."market_id" AND f."id" = n."refund_id" AND f."state" = 'succeeded'
      AND f."shipping_gross_amount" = n."delivery_amount"
    WHERE n."market_id" = NEW."market_id" AND n."id" = note
    GROUP BY n."market_id", n."refund_id", n."gross_amount", n."tax_amount", n."platform_paid_amount"
    HAVING sum(l."gross_amount") = n."gross_amount" AND sum(l."tax_amount") = n."tax_amount"
      AND sum(l."platform_paid_amount") = n."platform_paid_amount"
      AND count(*) = (
        SELECT count(*) FROM "ordering"."refund_lines" AS o
        WHERE o."market_id" = n."market_id" AND o."refund_id" = n."refund_id")) THEN
    RAISE EXCEPTION 'ordering.adjustment_notes: a note differs from its refund'
      USING ERRCODE = 'check_violation';
  END IF;
  -- Asked by the note alone: a line has no invoice of its own.
  IF TG_TABLE_NAME <> 'adjustment_notes' THEN
    RETURN NULL;
  END IF;
  IF EXISTS (
    SELECT 1 FROM "ordering"."invoices" AS i
    JOIN "ordering"."adjustment_notes" AS n
      ON n."market_id" = i."market_id" AND n."invoice_id" = i."id"
    WHERE i."market_id" = NEW."market_id" AND i."id" = NEW."invoice_id"
    GROUP BY i."gross_amount", i."tax_amount", i."platform_paid_amount"
    HAVING sum(n."gross_amount") > i."gross_amount" OR sum(n."tax_amount") > i."tax_amount"
      OR sum(n."platform_paid_amount") > i."platform_paid_amount") THEN
    RAISE EXCEPTION 'ordering.adjustment_notes: more is taken back than was invoiced'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END; $$;
CREATE CONSTRAINT TRIGGER "adjustment_notes_match" AFTER INSERT ON "ordering"."adjustment_notes"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "ordering"."adjustment_note_matches"();
CREATE CONSTRAINT TRIGGER "adjustment_note_lines_match" AFTER INSERT ON "ordering"."adjustment_note_lines"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "ordering"."adjustment_note_matches"();

-- A task starts open and ends once: with its note, or without one when its seller order gets no invoice. Its attempts
-- only grow.
CREATE FUNCTION "ordering"."guard_adjustment_note_task"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."state" = 'pending' AND NEW."attempts" = 0 THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'ordering.adjustment_note_tasks: a task starts open'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."state" = 'pending' AND NEW."attempts" >= OLD."attempts"
    AND to_jsonb(NEW) - ARRAY['state', 'attempts', 'next_attempt_at']
      = to_jsonb(OLD) - ARRAY['state', 'attempts', 'next_attempt_at']
    AND (CASE NEW."state"
      WHEN 'pending' THEN true
      WHEN 'issued' THEN EXISTS (
        SELECT 1 FROM "ordering"."adjustment_notes" AS n
        WHERE n."market_id" = NEW."market_id" AND n."refund_id" = NEW."refund_id")
      ELSE EXISTS (
        SELECT 1 FROM "ordering"."invoice_tasks" AS t
        WHERE t."market_id" = NEW."market_id" AND t."seller_order_id" = NEW."seller_order_id"
          AND t."state" = 'not-needed')
    END) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'ordering.adjustment_note_tasks: this change is not allowed'
    USING ERRCODE = 'restrict_violation';
END; $$;
CREATE TRIGGER "adjustment_note_tasks_guard" BEFORE INSERT OR UPDATE ON "ordering"."adjustment_note_tasks"
  FOR EACH ROW EXECUTE FUNCTION "ordering"."guard_adjustment_note_task"();

-- Grants: a note and its lines are written once; nothing is ever removed.
GRANT SELECT, INSERT, UPDATE ("state", "attempts", "next_attempt_at") ON TABLE "ordering"."adjustment_note_tasks" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "ordering"."adjustment_notes" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "ordering"."adjustment_note_lines" TO "mondapac_app";

COMMIT;
