-- Invoices of paid seller orders with a number series per seller (ADR-0073, addendum of 27 Dec 2026;
-- tax section PR 3.1): four new tables, nothing existing is changed and nothing is backfilled. The node
-- of the release before knows none of them. Nothing is written until the Market's invoice switch is
-- on, and no invoice until the tax adviser's topic `tax-invoice` is open too. The foreign keys lock `seller_orders` and
-- `order_lines` against writes for a moment only: the tables that refer to them are empty.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;

-- CreateTable
CREATE TABLE "ordering"."invoice_tasks" (
    "seller_order_id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "order_id" UUID NOT NULL,
    "seller_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "facts_sealed" TEXT,
    "state" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "invoice_tasks_pkey" PRIMARY KEY ("seller_order_id")
);

-- CreateTable
CREATE TABLE "ordering"."invoice_sequences" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "series" TEXT NOT NULL,
    "last_number" BIGINT NOT NULL,

    CONSTRAINT "invoice_sequences_pkey" PRIMARY KEY ("market_id","seller_id","series")
);

-- CreateTable
CREATE TABLE "ordering"."invoices" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "order_id" UUID NOT NULL,
    "seller_order_id" UUID NOT NULL,
    "seller_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "series" TEXT NOT NULL,
    "sequence_number" BIGINT NOT NULL,
    "document_number" TEXT NOT NULL,
    "issued_at" TIMESTAMPTZ(6) NOT NULL,
    "issued_on" DATE NOT NULL,
    "issue_zone" TEXT NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "gross_amount" BIGINT NOT NULL,
    "tax_amount" BIGINT NOT NULL,
    "platform_paid_amount" BIGINT NOT NULL,
    "order_total" BIGINT NOT NULL,
    "buyer_named_from" BIGINT NOT NULL,
    "buyer_named" BOOLEAN NOT NULL,
    "parties_sealed" TEXT NOT NULL,

    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ordering"."invoice_lines" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "invoice_id" UUID NOT NULL,
    "seller_order_id" UUID NOT NULL,
    "order_line_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "product_name" TEXT NOT NULL,
    "variant_label" TEXT,
    "quantity" INTEGER NOT NULL,
    "unit_amount" BIGINT NOT NULL,
    "line_amount" BIGINT NOT NULL,
    "discount_amount" BIGINT NOT NULL,
    "tax_inclusive" BOOLEAN NOT NULL,
    "tax_rate_bps" INTEGER NOT NULL,
    "tax_amount" BIGINT NOT NULL,
    "gross_amount" BIGINT NOT NULL,
    "platform_paid_amount" BIGINT NOT NULL,

    CONSTRAINT "invoice_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "invoice_tasks_market_id_seller_order_id_order_id_seller_id_key" ON "ordering"."invoice_tasks"("market_id", "seller_order_id", "order_id", "seller_id");

-- CreateIndex
CREATE INDEX "invoices_market_id_order_id_idx" ON "ordering"."invoices"("market_id", "order_id");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_market_id_seller_id_series_sequence_number_key" ON "ordering"."invoices"("market_id", "seller_id", "series", "sequence_number");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_market_id_seller_order_id_order_id_seller_id_key" ON "ordering"."invoices"("market_id", "seller_order_id", "order_id", "seller_id");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_market_id_id_seller_order_id_key" ON "ordering"."invoices"("market_id", "id", "seller_order_id");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_lines_market_id_invoice_id_position_key" ON "ordering"."invoice_lines"("market_id", "invoice_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_lines_market_id_order_line_id_key" ON "ordering"."invoice_lines"("market_id", "order_line_id");

-- AddForeignKey
ALTER TABLE "ordering"."invoice_tasks" ADD CONSTRAINT "invoice_tasks_market_id_seller_order_id_order_id_seller_id_fkey" FOREIGN KEY ("market_id", "seller_order_id", "order_id", "seller_id") REFERENCES "ordering"."seller_orders"("market_id", "id", "order_id", "seller_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ordering"."invoices" ADD CONSTRAINT "invoices_market_id_seller_order_id_order_id_seller_id_fkey" FOREIGN KEY ("market_id", "seller_order_id", "order_id", "seller_id") REFERENCES "ordering"."seller_orders"("market_id", "id", "order_id", "seller_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ordering"."invoice_lines" ADD CONSTRAINT "invoice_lines_market_id_invoice_id_seller_order_id_fkey" FOREIGN KEY ("market_id", "invoice_id", "seller_order_id") REFERENCES "ordering"."invoices"("market_id", "id", "seller_order_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ordering"."invoice_lines" ADD CONSTRAINT "invoice_lines_market_id_order_line_id_seller_order_id_quan_fkey" FOREIGN KEY ("market_id", "order_line_id", "seller_order_id", "quantity") REFERENCES "ordering"."order_lines"("market_id", "id", "seller_order_id", "quantity") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- Hand-written: CHECKs.
ALTER TABLE "ordering"."invoice_tasks"
  ADD CONSTRAINT "invoice_tasks_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "invoice_tasks_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "invoice_tasks_state_check" CHECK ("state" IN ('pending', 'issued', 'not-needed')),
  -- The sealed names stay only while the invoice is still to be issued.
  ADD CONSTRAINT "invoice_tasks_facts_sealed_check" CHECK (
    ("state" = 'pending') = ("facts_sealed" IS NOT NULL)
    AND ("facts_sealed" IS NULL OR char_length("facts_sealed") BETWEEN 1 AND 4194304)),
  ADD CONSTRAINT "invoice_tasks_attempts_check" CHECK ("attempts" >= 0);

ALTER TABLE "ordering"."invoice_sequences"
  ADD CONSTRAINT "invoice_sequences_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "invoice_sequences_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "invoice_sequences_series_check" CHECK ("series" IN ('invoice')),
  ADD CONSTRAINT "invoice_sequences_last_number_check" CHECK ("last_number" >= 1);

ALTER TABLE "ordering"."invoices"
  ADD CONSTRAINT "invoices_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "invoices_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "invoices_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "invoices_kind_check" CHECK ("kind" IN ('tax-document', 'plain-document')),
  ADD CONSTRAINT "invoices_document_number_check" CHECK (
    "series" = 'invoice' AND "sequence_number" >= 1
    AND "document_number" = 'INV-' || CASE WHEN "sequence_number" < 1000000
      THEN lpad("sequence_number"::text, 6, '0') ELSE "sequence_number"::text END),
  ADD CONSTRAINT "invoices_issue_zone_check" CHECK (char_length("issue_zone") BETWEEN 1 AND 64),
  -- A plain invoice never shows tax.
  ADD CONSTRAINT "invoices_amounts_check" CHECK (
    "gross_amount" >= 0 AND "tax_amount" BETWEEN 0 AND "gross_amount"
    AND "platform_paid_amount" BETWEEN 0 AND "gross_amount"
    AND ("kind" = 'tax-document' OR "tax_amount" = 0)),
  ADD CONSTRAINT "invoices_buyer_named_check" CHECK (
    "order_total" >= 0 AND "buyer_named_from" >= 0
    AND "buyer_named" = ("order_total" >= "buyer_named_from")),
  ADD CONSTRAINT "invoices_parties_sealed_check" CHECK (
    char_length("parties_sealed") BETWEEN 1 AND 8192);

ALTER TABLE "ordering"."invoice_lines"
  ADD CONSTRAINT "invoice_lines_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "invoice_lines_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "invoice_lines_position_check" CHECK ("position" >= 1),
  ADD CONSTRAINT "invoice_lines_names_check" CHECK (
    char_length("product_name") BETWEEN 1 AND 1000
    AND char_length("variant_label") BETWEEN 1 AND 1000),
  ADD CONSTRAINT "invoice_lines_tax_rate_check" CHECK ("tax_rate_bps" BETWEEN 0 AND 5000),
  ADD CONSTRAINT "invoice_lines_amounts_check" CHECK (
    "quantity" >= 1 AND "unit_amount" >= 0 AND "line_amount" = "unit_amount" * "quantity"
    AND "discount_amount" BETWEEN 0 AND "line_amount"
    AND "gross_amount" = "line_amount" - "discount_amount"
      + CASE WHEN "tax_inclusive" THEN 0 ELSE "tax_amount" END
    AND "tax_amount" BETWEEN 0 AND "gross_amount"
    AND "platform_paid_amount" BETWEEN 0 AND "gross_amount");

-- Hand-written: the worker's read of the open tasks (Prisma does not model a partial index).
CREATE INDEX "invoice_tasks_pending_idx"
  ON "ordering"."invoice_tasks" ("market_id", "next_attempt_at", "seller_order_id")
  WHERE "state" = 'pending';

-- Hand-written guards (SECURITY INVOKER, a fixed search_path, schema-qualified names). They hold for
-- every role, the owner included.
CREATE FUNCTION "ordering"."reject_invoice_change"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION '%.%: % is not allowed', TG_TABLE_SCHEMA, TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END; $$;
CREATE TRIGGER "invoices_immutable" BEFORE UPDATE OR DELETE ON "ordering"."invoices"
  FOR EACH ROW EXECUTE FUNCTION "ordering"."reject_invoice_change"();
CREATE TRIGGER "invoices_no_truncate" BEFORE TRUNCATE ON "ordering"."invoices"
  FOR EACH STATEMENT EXECUTE FUNCTION "ordering"."reject_invoice_change"();
CREATE TRIGGER "invoice_lines_immutable" BEFORE UPDATE OR DELETE ON "ordering"."invoice_lines"
  FOR EACH ROW EXECUTE FUNCTION "ordering"."reject_invoice_change"();
CREATE TRIGGER "invoice_lines_no_truncate" BEFORE TRUNCATE ON "ordering"."invoice_lines"
  FOR EACH STATEMENT EXECUTE FUNCTION "ordering"."reject_invoice_change"();
CREATE TRIGGER "invoice_sequences_no_delete" BEFORE DELETE ON "ordering"."invoice_sequences"
  FOR EACH ROW EXECUTE FUNCTION "ordering"."reject_invoice_change"();
CREATE TRIGGER "invoice_sequences_no_truncate" BEFORE TRUNCATE ON "ordering"."invoice_sequences"
  FOR EACH STATEMENT EXECUTE FUNCTION "ordering"."reject_invoice_change"();

-- A series starts at 1 and grows by exactly 1.
CREATE FUNCTION "ordering"."guard_invoice_sequence"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF (TG_OP = 'INSERT' AND NEW."last_number" = 1)
    OR (TG_OP = 'UPDATE' AND NEW."last_number" = OLD."last_number" + 1
      AND to_jsonb(NEW) - 'last_number' = to_jsonb(OLD) - 'last_number') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'ordering.invoice_sequences: a series grows by one'
    USING ERRCODE = 'restrict_violation';
END; $$;
CREATE TRIGGER "invoice_sequences_guard" BEFORE INSERT OR UPDATE ON "ordering"."invoice_sequences"
  FOR EACH ROW EXECUTE FUNCTION "ordering"."guard_invoice_sequence"();

-- At commit every number that was taken has its document: no gap can be stored.
CREATE FUNCTION "ordering"."invoice_number_is_used"() RETURNS trigger LANGUAGE plpgsql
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
CREATE CONSTRAINT TRIGGER "invoice_sequences_number_is_used" AFTER INSERT OR UPDATE
  ON "ordering"."invoice_sequences" DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "ordering"."invoice_number_is_used"();

-- An invoice takes the number its series just gave: never one of its own.
CREATE FUNCTION "ordering"."guard_invoice_number"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "ordering"."invoice_sequences" AS s
    WHERE s."market_id" = NEW."market_id" AND s."seller_id" = NEW."seller_id"
      AND s."series" = NEW."series" AND s."last_number" = NEW."sequence_number") THEN
    RAISE EXCEPTION 'ordering.invoices: the number is not the last of its series'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "invoices_number_guard" BEFORE INSERT ON "ordering"."invoices"
  FOR EACH ROW EXECUTE FUNCTION "ordering"."guard_invoice_number"();

-- At commit an invoice adds up to its lines and has every line of its seller order, whichever of the two
-- was written: so no line can be left out, or added to an invoice later.
CREATE FUNCTION "ordering"."invoice_matches_lines"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  invoice UUID;
BEGIN
  IF TG_TABLE_NAME = 'invoices' THEN invoice := NEW."id"; ELSE invoice := NEW."invoice_id"; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "ordering"."invoices" AS i
    JOIN "ordering"."invoice_lines" AS l
      ON l."market_id" = i."market_id" AND l."invoice_id" = i."id"
    WHERE i."market_id" = NEW."market_id" AND i."id" = invoice
    GROUP BY i."market_id", i."seller_order_id", i."gross_amount", i."tax_amount", i."platform_paid_amount"
    HAVING sum(l."gross_amount") = i."gross_amount" AND sum(l."tax_amount") = i."tax_amount"
      AND sum(l."platform_paid_amount") = i."platform_paid_amount"
      AND count(*) = (
        SELECT count(*) FROM "ordering"."order_lines" AS o
        WHERE o."market_id" = i."market_id" AND o."seller_order_id" = i."seller_order_id")) THEN
    RAISE EXCEPTION 'ordering.invoices: an invoice differs from its lines'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END; $$;
CREATE CONSTRAINT TRIGGER "invoices_match_lines" AFTER INSERT ON "ordering"."invoices"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "ordering"."invoice_matches_lines"();
CREATE CONSTRAINT TRIGGER "invoice_lines_match_invoice" AFTER INSERT ON "ordering"."invoice_lines"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "ordering"."invoice_matches_lines"();

-- A task ends once: with its invoice, or without one when the seller order was cancelled first. Its
-- attempts only grow, and the names in it are never replaced.
CREATE FUNCTION "ordering"."guard_invoice_task"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF OLD."state" = 'pending' AND NEW."attempts" >= OLD."attempts"
    AND to_jsonb(NEW) - ARRAY['state', 'attempts', 'next_attempt_at', 'facts_sealed']
      = to_jsonb(OLD) - ARRAY['state', 'attempts', 'next_attempt_at', 'facts_sealed']
    AND (NEW."facts_sealed" IS NULL OR NEW."facts_sealed" = OLD."facts_sealed")
    AND (CASE NEW."state"
      WHEN 'pending' THEN true
      WHEN 'issued' THEN EXISTS (
        SELECT 1 FROM "ordering"."invoices" AS i
        WHERE i."market_id" = NEW."market_id" AND i."id" = NEW."invoice_id"
          AND i."seller_order_id" = NEW."seller_order_id")
      ELSE EXISTS (
        SELECT 1 FROM "ordering"."seller_orders" AS s
        WHERE s."market_id" = NEW."market_id" AND s."id" = NEW."seller_order_id"
          AND s."cancelled_at" IS NOT NULL)
    END) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'ordering.invoice_tasks: this change is not allowed'
    USING ERRCODE = 'restrict_violation';
END; $$;
CREATE TRIGGER "invoice_tasks_guard" BEFORE UPDATE ON "ordering"."invoice_tasks"
  FOR EACH ROW EXECUTE FUNCTION "ordering"."guard_invoice_task"();

-- Grants: an invoice and its lines are written once; nothing is ever removed.
GRANT SELECT, INSERT, UPDATE ("state", "attempts", "next_attempt_at", "facts_sealed") ON TABLE "ordering"."invoice_tasks" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("last_number") ON TABLE "ordering"."invoice_sequences" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "ordering"."invoices" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "ordering"."invoice_lines" TO "mondapac_app";

COMMIT;
