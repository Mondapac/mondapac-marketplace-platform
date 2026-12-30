-- Mondapac's tax invoice to a seller for the commission of one payout, and the adjustment note of commission
-- that a refund gave back (ADR-0073, note of 27 Dec 2026 on PR 3.5): five new tables, nothing existing is
-- changed and nothing is backfilled. The node of the release before knows none of them. From this release
-- on every payout that becomes final leaves a task; no document is issued until the Market's switch is on and
-- the tax adviser's topics are open. The foreign keys lock `payouts` against writes for a moment only: the
-- tables that refer to it are empty.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;

-- CreateTable
CREATE TABLE "commission_payouts"."commission_invoice_tasks" (
    "payout_id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "state" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "commission_invoice_tasks_pkey" PRIMARY KEY ("payout_id")
);

-- CreateTable
CREATE TABLE "commission_payouts"."commission_return_tasks" (
    "refund_id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "seller_order_id" UUID NOT NULL,
    "state" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "commission_return_tasks_pkey" PRIMARY KEY ("refund_id")
);

-- CreateTable
CREATE TABLE "commission_payouts"."commission_document_sequences" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "series" TEXT NOT NULL,
    "series_code" CHAR(5) NOT NULL,
    "last_number" BIGINT NOT NULL,

    CONSTRAINT "commission_document_sequences_pkey" PRIMARY KEY ("market_id","seller_id","series")
);

-- CreateTable
CREATE TABLE "commission_payouts"."commission_documents" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "kind" TEXT NOT NULL,
    "payout_id" UUID,
    "refund_id" UUID,
    "invoice_id" UUID,
    "rule_version_id" UUID,
    "sequence_number" BIGINT NOT NULL,
    "document_number" TEXT NOT NULL,
    "issued_at" TIMESTAMPTZ(6) NOT NULL,
    "issued_on" DATE NOT NULL,
    "issue_zone" TEXT NOT NULL,
    "charged_commission" BIGINT NOT NULL,
    "charged_tax" BIGINT NOT NULL,
    "returned_commission" BIGINT NOT NULL,
    "returned_tax" BIGINT NOT NULL,
    "line_count" INTEGER NOT NULL,
    "parties_sealed" TEXT NOT NULL,

    CONSTRAINT "commission_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "commission_payouts"."commission_document_lines" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "document_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "line_count" INTEGER NOT NULL,
    "seller_order_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "refund_id" UUID,
    "basis" TEXT NOT NULL,
    "base_amount" BIGINT NOT NULL,
    "commission_amount" BIGINT NOT NULL,
    "tax_amount" BIGINT NOT NULL,
    "commission_rate_bps" INTEGER,
    "tax_rate_bps" INTEGER NOT NULL,

    CONSTRAINT "commission_document_lines_pkey" PRIMARY KEY ("market_id","document_id","position")
);

-- CreateIndex
CREATE UNIQUE INDEX "commission_invoice_tasks_payout_key" ON "commission_payouts"."commission_invoice_tasks"("market_id", "payout_id", "seller_id", "currency");

-- CreateIndex
CREATE INDEX "commission_return_tasks_market_id_seller_order_id_idx" ON "commission_payouts"."commission_return_tasks"("market_id", "seller_order_id");

-- CreateIndex
CREATE UNIQUE INDEX "commission_document_sequences_market_id_series_code_key" ON "commission_payouts"."commission_document_sequences"("market_id", "series_code");

-- CreateIndex
CREATE UNIQUE INDEX "commission_documents_market_id_refund_id_key" ON "commission_payouts"."commission_documents"("market_id", "refund_id");

-- CreateIndex
CREATE INDEX "commission_documents_market_id_invoice_id_idx" ON "commission_payouts"."commission_documents"("market_id", "invoice_id", "sequence_number");

-- CreateIndex
CREATE UNIQUE INDEX "commission_documents_payout_key" ON "commission_payouts"."commission_documents"("market_id", "payout_id", "seller_id", "currency");

-- CreateIndex
CREATE UNIQUE INDEX "commission_documents_market_id_id_seller_id_currency_key" ON "commission_payouts"."commission_documents"("market_id", "id", "seller_id", "currency");

-- CreateIndex
CREATE UNIQUE INDEX "commission_documents_market_id_id_line_count_key" ON "commission_payouts"."commission_documents"("market_id", "id", "line_count");

-- CreateIndex
CREATE UNIQUE INDEX "commission_documents_market_id_document_number_key" ON "commission_payouts"."commission_documents"("market_id", "document_number");

-- CreateIndex
CREATE UNIQUE INDEX "commission_documents_market_id_seller_id_kind_number_key" ON "commission_payouts"."commission_documents"("market_id", "seller_id", "kind", "sequence_number");

-- AddForeignKey
ALTER TABLE "commission_payouts"."commission_invoice_tasks" ADD CONSTRAINT "commission_invoice_tasks_payout_fkey" FOREIGN KEY ("market_id", "payout_id", "seller_id", "currency") REFERENCES "commission_payouts"."payouts"("market_id", "id", "seller_id", "currency") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "commission_payouts"."commission_documents" ADD CONSTRAINT "commission_documents_payout_fkey" FOREIGN KEY ("market_id", "payout_id", "seller_id", "currency") REFERENCES "commission_payouts"."payouts"("market_id", "id", "seller_id", "currency") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "commission_payouts"."commission_documents" ADD CONSTRAINT "commission_documents_invoice_fkey" FOREIGN KEY ("market_id", "invoice_id", "seller_id", "currency") REFERENCES "commission_payouts"."commission_documents"("market_id", "id", "seller_id", "currency") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "commission_payouts"."commission_document_lines" ADD CONSTRAINT "commission_document_lines_document_fkey" FOREIGN KEY ("market_id", "document_id", "line_count") REFERENCES "commission_payouts"."commission_documents"("market_id", "id", "line_count") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written: a posting of the ledger is on one document only. Prisma does not model NULLS NOT DISTINCT.
CREATE UNIQUE INDEX "commission_document_lines_posting_key"
  ON "commission_payouts"."commission_document_lines" ("market_id", "seller_order_id", "refund_id")
  NULLS NOT DISTINCT;

-- Hand-written: the worker's reads of the open tasks (Prisma does not model a partial index).
CREATE INDEX "commission_invoice_tasks_pending_idx"
  ON "commission_payouts"."commission_invoice_tasks" ("market_id", "next_attempt_at", "payout_id")
  WHERE "state" = 'pending';
CREATE INDEX "commission_return_tasks_pending_idx"
  ON "commission_payouts"."commission_return_tasks" ("market_id", "next_attempt_at", "refund_id")
  WHERE "state" = 'pending';
CREATE INDEX "commission_return_tasks_pending_seller_idx"
  ON "commission_payouts"."commission_return_tasks" ("market_id", "seller_id", "created_at", "refund_id")
  WHERE "state" = 'pending';

-- Hand-written: CHECKs.
ALTER TABLE "commission_payouts"."commission_invoice_tasks"
  ADD CONSTRAINT "commission_invoice_tasks_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "commission_invoice_tasks_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "commission_invoice_tasks_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "commission_invoice_tasks_state_check" CHECK ("state" IN ('pending', 'issued', 'not-needed')),
  ADD CONSTRAINT "commission_invoice_tasks_attempts_check" CHECK ("attempts" >= 0);

ALTER TABLE "commission_payouts"."commission_return_tasks"
  ADD CONSTRAINT "commission_return_tasks_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "commission_return_tasks_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "commission_return_tasks_state_check" CHECK (
    "state" IN ('pending', 'documented', 'not-needed')),
  ADD CONSTRAINT "commission_return_tasks_attempts_check" CHECK ("attempts" >= 0);

ALTER TABLE "commission_payouts"."commission_document_sequences"
  ADD CONSTRAINT "commission_document_sequences_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "commission_document_sequences_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "commission_document_sequences_series_check" CHECK ("series" IN ('invoice', 'adjustment')),
  -- No 0, 1, I, L or O: people type these numbers.
  ADD CONSTRAINT "commission_document_sequences_series_code_check" CHECK (
    "series_code" ~ '^[2-9A-HJKMNP-Z]{5}$'),
  ADD CONSTRAINT "commission_document_sequences_last_number_check" CHECK ("last_number" >= 1);

ALTER TABLE "commission_payouts"."commission_documents"
  ADD CONSTRAINT "commission_documents_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "commission_documents_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "commission_documents_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "commission_documents_kind_check" CHECK (
    CASE "kind"
      WHEN 'invoice' THEN "payout_id" IS NOT NULL AND "refund_id" IS NULL AND "invoice_id" IS NULL
      WHEN 'adjustment' THEN "payout_id" IS NULL AND "refund_id" IS NOT NULL AND "invoice_id" IS NOT NULL
        AND "charged_commission" = 0 AND "charged_tax" = 0 AND "line_count" = 1
      ELSE false END),
  ADD CONSTRAINT "commission_documents_sequence_number_check" CHECK ("sequence_number" >= 1),
  ADD CONSTRAINT "commission_documents_issue_zone_check" CHECK (char_length("issue_zone") BETWEEN 1 AND 64),
  -- An invoice never falls below zero: what is left over waits for a later document.
  ADD CONSTRAINT "commission_documents_amounts_check" CHECK (
    "charged_commission" >= 0 AND "charged_tax" >= 0 AND "returned_commission" >= 0 AND "returned_tax" >= 0
    AND ("kind" <> 'invoice'
      OR ("returned_commission" <= "charged_commission" AND "returned_tax" <= "charged_tax"))),
  ADD CONSTRAINT "commission_documents_line_count_check" CHECK ("line_count" >= 1),
  ADD CONSTRAINT "commission_documents_parties_sealed_check" CHECK (
    char_length("parties_sealed") BETWEEN 1 AND 8192);

ALTER TABLE "commission_payouts"."commission_document_lines"
  ADD CONSTRAINT "commission_document_lines_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "commission_document_lines_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "commission_document_lines_position_check" CHECK ("position" BETWEEN 1 AND "line_count"),
  ADD CONSTRAINT "commission_document_lines_basis_check" CHECK (
    "basis" IN ('payout', 'outside') OR ("basis" = 'earlier' AND "refund_id" IS NOT NULL)),
  ADD CONSTRAINT "commission_document_lines_rates_check" CHECK (
    "commission_rate_bps" BETWEEN 0 AND 10000 AND "tax_rate_bps" BETWEEN 0 AND 10000),
  ADD CONSTRAINT "commission_document_lines_amounts_check" CHECK (
    "base_amount" >= 0 AND "commission_amount" >= 0 AND "tax_amount" >= 0);

-- Hand-written guards (SECURITY INVOKER, a fixed search_path, schema-qualified names). They hold for
-- every role, the owner included.
CREATE FUNCTION "commission_payouts"."reject_commission_document_change"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION '%.%: % is not allowed', TG_TABLE_SCHEMA, TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END; $$;
CREATE TRIGGER "commission_documents_immutable" BEFORE UPDATE OR DELETE ON "commission_payouts"."commission_documents"
  FOR EACH ROW EXECUTE FUNCTION "commission_payouts"."reject_commission_document_change"();
CREATE TRIGGER "commission_documents_no_truncate" BEFORE TRUNCATE ON "commission_payouts"."commission_documents"
  FOR EACH STATEMENT EXECUTE FUNCTION "commission_payouts"."reject_commission_document_change"();
CREATE TRIGGER "commission_document_lines_immutable" BEFORE UPDATE OR DELETE ON "commission_payouts"."commission_document_lines"
  FOR EACH ROW EXECUTE FUNCTION "commission_payouts"."reject_commission_document_change"();
CREATE TRIGGER "commission_document_lines_no_truncate" BEFORE TRUNCATE ON "commission_payouts"."commission_document_lines"
  FOR EACH STATEMENT EXECUTE FUNCTION "commission_payouts"."reject_commission_document_change"();
CREATE TRIGGER "commission_document_sequences_immutable" BEFORE DELETE ON "commission_payouts"."commission_document_sequences"
  FOR EACH ROW EXECUTE FUNCTION "commission_payouts"."reject_commission_document_change"();
CREATE TRIGGER "commission_document_sequences_no_truncate" BEFORE TRUNCATE ON "commission_payouts"."commission_document_sequences"
  FOR EACH STATEMENT EXECUTE FUNCTION "commission_payouts"."reject_commission_document_change"();
CREATE TRIGGER "commission_invoice_tasks_immutable" BEFORE DELETE ON "commission_payouts"."commission_invoice_tasks"
  FOR EACH ROW EXECUTE FUNCTION "commission_payouts"."reject_commission_document_change"();
CREATE TRIGGER "commission_invoice_tasks_no_truncate" BEFORE TRUNCATE ON "commission_payouts"."commission_invoice_tasks"
  FOR EACH STATEMENT EXECUTE FUNCTION "commission_payouts"."reject_commission_document_change"();
CREATE TRIGGER "commission_return_tasks_immutable" BEFORE DELETE ON "commission_payouts"."commission_return_tasks"
  FOR EACH ROW EXECUTE FUNCTION "commission_payouts"."reject_commission_document_change"();
CREATE TRIGGER "commission_return_tasks_no_truncate" BEFORE TRUNCATE ON "commission_payouts"."commission_return_tasks"
  FOR EACH STATEMENT EXECUTE FUNCTION "commission_payouts"."reject_commission_document_change"();

-- A series starts at 1, grows by exactly 1 and keeps its code.
CREATE FUNCTION "commission_payouts"."guard_commission_document_sequence"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF (TG_OP = 'INSERT' AND NEW."last_number" = 1)
    OR (TG_OP = 'UPDATE' AND NEW."last_number" = OLD."last_number" + 1
      AND to_jsonb(NEW) - 'last_number' = to_jsonb(OLD) - 'last_number') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'commission_payouts.commission_document_sequences: a series grows by one'
    USING ERRCODE = 'restrict_violation';
END; $$;
CREATE TRIGGER "commission_document_sequences_guard" BEFORE INSERT OR UPDATE
  ON "commission_payouts"."commission_document_sequences"
  FOR EACH ROW EXECUTE FUNCTION "commission_payouts"."guard_commission_document_sequence"();

-- At commit every number that was taken has its document: no gap can be stored.
CREATE FUNCTION "commission_payouts"."commission_document_number_is_used"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "commission_payouts"."commission_documents" AS d
    WHERE d."market_id" = NEW."market_id" AND d."seller_id" = NEW."seller_id"
      AND d."kind" = NEW."series" AND d."sequence_number" = NEW."last_number") THEN
    RAISE EXCEPTION 'commission_payouts.commission_document_sequences: a number without its document'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NULL;
END; $$;
CREATE CONSTRAINT TRIGGER "commission_document_sequences_number_is_used" AFTER INSERT OR UPDATE
  ON "commission_payouts"."commission_document_sequences" DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "commission_payouts"."commission_document_number_is_used"();

-- A document takes the number its series just gave, written with the code of the series.
CREATE FUNCTION "commission_payouts"."guard_commission_document_number"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "commission_payouts"."commission_document_sequences" AS s
    WHERE s."market_id" = NEW."market_id" AND s."seller_id" = NEW."seller_id"
      AND s."series" = NEW."kind" AND s."last_number" = NEW."sequence_number"
      AND NEW."document_number" = CASE NEW."kind" WHEN 'invoice' THEN 'COM-' ELSE 'CMA-' END
        || s."series_code" || '-' || CASE WHEN NEW."sequence_number" < 1000000
          THEN lpad(NEW."sequence_number"::text, 6, '0') ELSE NEW."sequence_number"::text END) THEN
    RAISE EXCEPTION 'commission_payouts.commission_documents: the number is not the last of its series'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "commission_documents_number_guard" BEFORE INSERT ON "commission_payouts"."commission_documents"
  FOR EACH ROW EXECUTE FUNCTION "commission_payouts"."guard_commission_document_number"();

-- At commit a document has all its lines and adds up to them, and an invoice's payout is final. Asked once
-- per document: a line cannot come later (its position is within `line_count`, which is in the key).
CREATE FUNCTION "commission_payouts"."commission_document_matches_lines"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "commission_payouts"."commission_document_lines" AS l
    WHERE l."market_id" = NEW."market_id" AND l."document_id" = NEW."id"
    HAVING count(*) = NEW."line_count"
      AND COALESCE(sum(l."commission_amount") FILTER (WHERE l."refund_id" IS NULL), 0) = NEW."charged_commission"
      AND COALESCE(sum(l."tax_amount") FILTER (WHERE l."refund_id" IS NULL), 0) = NEW."charged_tax"
      AND COALESCE(sum(l."commission_amount") FILTER (WHERE l."refund_id" IS NOT NULL), 0) = NEW."returned_commission"
      AND COALESCE(sum(l."tax_amount") FILTER (WHERE l."refund_id" IS NOT NULL), 0) = NEW."returned_tax") THEN
    RAISE EXCEPTION 'commission_payouts.commission_documents: a document differs from its lines'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."kind" = 'invoice' AND NOT EXISTS (
    SELECT 1 FROM "commission_payouts"."payouts" AS p
    WHERE p."market_id" = NEW."market_id" AND p."id" = NEW."payout_id"
      AND p."state" IN ('paid', 'settled-by-netting')) THEN
    RAISE EXCEPTION 'commission_payouts.commission_documents: the payout is not final'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END; $$;
CREATE CONSTRAINT TRIGGER "commission_documents_match_lines" AFTER INSERT
  ON "commission_payouts"."commission_documents" DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "commission_payouts"."commission_document_matches_lines"();

-- At commit a line is what the ledger says of its posting, of the document's own seller and currency. What a
-- refund gave back stands beside or after the commission it lowers; a note is about its own refund alone and
-- names the invoice that holds that commission.
CREATE FUNCTION "commission_payouts"."commission_document_line_matches_ledger"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "commission_payouts"."commission_documents" AS d
    JOIN "commission_payouts"."ledger_entries" AS e
      ON e."market_id" = d."market_id" AND e."seller_order_id" = NEW."seller_order_id"
      AND e."seller_id" = d."seller_id" AND e."currency" = d."currency" AND e."order_id" = NEW."order_id"
      AND e."source_id" IS NOT DISTINCT FROM NEW."refund_id"
      AND e."kind" IN ('commission', 'commission-tax', 'refund-commission', 'refund-commission-tax')
    WHERE d."market_id" = NEW."market_id" AND d."id" = NEW."document_id"
    HAVING sum(e."amount") FILTER (WHERE e."kind" IN ('commission', 'refund-commission')) = NEW."commission_amount"
      AND sum(e."base_amount") FILTER (WHERE e."kind" IN ('commission', 'refund-commission')) = NEW."base_amount"
      AND sum(e."amount") FILTER (WHERE e."kind" IN ('commission-tax', 'refund-commission-tax')) = NEW."tax_amount") THEN
    RAISE EXCEPTION 'commission_payouts.commission_document_lines: a line differs from the ledger'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."refund_id" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "commission_payouts"."commission_documents" AS d
    JOIN "commission_payouts"."commission_document_lines" AS c
      ON c."market_id" = d."market_id" AND c."seller_order_id" = NEW."seller_order_id" AND c."refund_id" IS NULL
    WHERE d."market_id" = NEW."market_id" AND d."id" = NEW."document_id"
      AND (d."kind" = 'invoice' OR (d."refund_id" = NEW."refund_id" AND d."invoice_id" = c."document_id"))) THEN
    RAISE EXCEPTION 'commission_payouts.commission_document_lines: no invoice holds the commission'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END; $$;
CREATE CONSTRAINT TRIGGER "commission_document_lines_match_ledger" AFTER INSERT
  ON "commission_payouts"."commission_document_lines" DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "commission_payouts"."commission_document_line_matches_ledger"();

-- A task starts open and ends once: with its document, or without one. Its attempts only grow.
CREATE FUNCTION "commission_payouts"."guard_commission_document_task"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."state" = 'pending' AND NEW."attempts" = 0 THEN
      RETURN NEW;
    END IF;
  ELSIF OLD."state" = 'pending' AND NEW."attempts" >= OLD."attempts"
    AND to_jsonb(NEW) - ARRAY['state', 'attempts', 'next_attempt_at']
      = to_jsonb(OLD) - ARRAY['state', 'attempts', 'next_attempt_at']
    AND (CASE NEW."state"
      WHEN 'issued' THEN EXISTS (
        SELECT 1 FROM "commission_payouts"."commission_documents" AS d
        WHERE d."market_id" = NEW."market_id"
          AND d."payout_id" = (to_jsonb(NEW) ->> 'payout_id')::uuid)
      WHEN 'documented' THEN EXISTS (
        SELECT 1 FROM "commission_payouts"."commission_document_lines" AS l
        WHERE l."market_id" = NEW."market_id"
          AND l."seller_order_id" = (to_jsonb(NEW) ->> 'seller_order_id')::uuid
          AND l."refund_id" = (to_jsonb(NEW) ->> 'refund_id')::uuid)
      ELSE true
    END) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION '%.%: this change is not allowed', TG_TABLE_SCHEMA, TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END; $$;
CREATE TRIGGER "commission_invoice_tasks_guard" BEFORE INSERT OR UPDATE
  ON "commission_payouts"."commission_invoice_tasks"
  FOR EACH ROW EXECUTE FUNCTION "commission_payouts"."guard_commission_document_task"();
CREATE TRIGGER "commission_return_tasks_guard" BEFORE INSERT OR UPDATE
  ON "commission_payouts"."commission_return_tasks"
  FOR EACH ROW EXECUTE FUNCTION "commission_payouts"."guard_commission_document_task"();

-- Grants: a document and its lines are written once; nothing is ever removed.
GRANT SELECT, INSERT, UPDATE ("state", "attempts", "next_attempt_at") ON TABLE "commission_payouts"."commission_invoice_tasks" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("state", "attempts", "next_attempt_at") ON TABLE "commission_payouts"."commission_return_tasks" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("last_number") ON TABLE "commission_payouts"."commission_document_sequences" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "commission_payouts"."commission_documents" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "commission_payouts"."commission_document_lines" TO "mondapac_app";

COMMIT;
