-- Tax corrections by an admin (catalog design 4.3; ADR-0073 decision 10.1; tax section PR 1.6): a
-- stored batch of up to 200 seller products, each with the revision and tax category the admin saw
-- and the tax category it gets. A worker publishes one `tax-override` revision per product (the kind
-- and its CHECKs exist since 20261008154557) and sends each seller one mail. Two new tables; the only
-- change to an existing one is a wider `source` list of `product_tax_acceptances`: a product
-- corrected to another value than its category gives is accepted as different by the same act.
-- Nothing is backfilled. Safety: a blocked statement fails, not queues.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "catalog"."product_tax_corrections" (
    "market_id" VARCHAR(8) NOT NULL,
    "id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "digest" TEXT NOT NULL,
    "created_by_account_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "confirmed_at" TIMESTAMPTZ(6),
    "finished_at" TIMESTAMPTZ(6),
    "lease_holder" UUID,
    "lease_expires_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL,

    CONSTRAINT "product_tax_corrections_pkey" PRIMARY KEY ("market_id","id")
);

-- CreateTable
CREATE TABLE "catalog"."product_tax_correction_items" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "correction_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "seller_id" UUID NOT NULL,
    "from_revision_id" UUID NOT NULL,
    "from_tax_code" TEXT NOT NULL,
    "to_tax_code" TEXT NOT NULL,
    "category_tax_code" TEXT,
    "state" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "skip_code" TEXT,
    "revision_id" UUID,
    "handled_at" TIMESTAMPTZ(6),
    "seller_notified_at" TIMESTAMPTZ(6),
    "notice_attempts" INTEGER NOT NULL DEFAULT 0,
    "notice_next_attempt_at" TIMESTAMPTZ(6),
    "notice_failed_at" TIMESTAMPTZ(6),

    CONSTRAINT "product_tax_correction_items_pkey" PRIMARY KEY ("market_id","correction_id","product_id")
);

-- AddForeignKey
ALTER TABLE "catalog"."product_tax_correction_items" ADD CONSTRAINT "product_tax_correction_items_market_id_correction_id_fkey" FOREIGN KEY ("market_id", "correction_id") REFERENCES "catalog"."product_tax_corrections"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "catalog"."product_tax_correction_items" ADD CONSTRAINT "product_tax_correction_items_market_id_product_id_fkey" FOREIGN KEY ("market_id", "product_id") REFERENCES "catalog"."products"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "catalog"."product_tax_correction_items" ADD CONSTRAINT "product_tax_correction_items_from_revision_fkey" FOREIGN KEY ("market_id", "product_id", "from_revision_id") REFERENCES "catalog"."product_revisions"("market_id", "product_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "catalog"."product_tax_correction_items" ADD CONSTRAINT "product_tax_correction_items_revision_fkey" FOREIGN KEY ("market_id", "product_id", "revision_id") REFERENCES "catalog"."product_revisions"("market_id", "product_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written.

-- A wider list, checked at once: the table is one release old and holds few rows.
ALTER TABLE "catalog"."product_tax_acceptances"
  DROP CONSTRAINT "product_tax_acceptances_source_check",
  ADD CONSTRAINT "product_tax_acceptances_source_check" CHECK (
    "source" IN ('review', 'list', 'correction'));

ALTER TABLE "catalog"."product_tax_corrections"
  ADD CONSTRAINT "product_tax_corrections_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "product_tax_corrections_state_check" CHECK (
    "state" IN ('draft', 'queued', 'running', 'done')),
  ADD CONSTRAINT "product_tax_corrections_reason_check" CHECK (char_length("reason") BETWEEN 10 AND 500),
  ADD CONSTRAINT "product_tax_corrections_digest_check" CHECK ("digest" ~ '^[0-9a-f]{64}$'),
  -- A draft is not confirmed; every other batch is. Only a done batch has an end.
  ADD CONSTRAINT "product_tax_corrections_confirmed_check" CHECK (
    ("state" = 'draft') = ("confirmed_at" IS NULL)),
  ADD CONSTRAINT "product_tax_corrections_finished_check" CHECK (
    ("state" = 'done') = ("finished_at" IS NOT NULL)),
  -- The lease (holder and expiry together) is held exactly while the batch runs.
  ADD CONSTRAINT "product_tax_corrections_lease_check" CHECK (
    ("lease_holder" IS NULL) = ("lease_expires_at" IS NULL)
    AND ("state" = 'running') = ("lease_expires_at" IS NOT NULL)),
  ADD CONSTRAINT "product_tax_corrections_version_check" CHECK ("version" >= 1);

ALTER TABLE "catalog"."product_tax_correction_items"
  ADD CONSTRAINT "product_tax_correction_items_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "product_tax_correction_items_codes_check" CHECK (
    "from_tax_code" ~ '^[a-z][a-z0-9_-]{0,63}$'
    AND "to_tax_code" ~ '^[a-z][a-z0-9_-]{0,63}$'
    AND ("category_tax_code" IS NULL OR "category_tax_code" ~ '^[a-z][a-z0-9_-]{0,63}$')
    AND "from_tax_code" <> "to_tax_code"),
  ADD CONSTRAINT "product_tax_correction_items_state_check" CHECK (
    "state" IN ('waiting', 'corrected', 'skipped', 'failed')),
  ADD CONSTRAINT "product_tax_correction_items_handled_check" CHECK (
    ("state" = 'waiting') = ("handled_at" IS NULL)),
  ADD CONSTRAINT "product_tax_correction_items_skip_check" CHECK (
    ("state" = 'skipped') = ("skip_code" IS NOT NULL)
    AND ("skip_code" IS NULL OR "skip_code" ~ '^[a-z][a-z0-9.-]{0,63}$')),
  ADD CONSTRAINT "product_tax_correction_items_revision_check" CHECK (
    ("state" = 'corrected') = ("revision_id" IS NOT NULL)),
  ADD CONSTRAINT "product_tax_correction_items_attempts_check" CHECK ("attempts" >= 0),
  -- The seller's mail is only about a corrected product; it is sent or given up, never both, and a
  -- retry time follows a try.
  ADD CONSTRAINT "product_tax_correction_items_notice_check" CHECK (
    "notice_attempts" >= 0
    AND ("state" = 'corrected'
      OR ("seller_notified_at" IS NULL AND "notice_failed_at" IS NULL AND "notice_attempts" = 0))
    AND ("notice_failed_at" IS NULL OR "seller_notified_at" IS NULL)
    AND ("notice_next_attempt_at" IS NULL OR "notice_attempts" > 0));

-- The worker's claim order: the open batches, confirmed first. A tick with nothing due reads only
-- this index. The items of a batch (at most 200) are read by their primary key.
CREATE INDEX "product_tax_corrections_market_id_queue_idx"
  ON "catalog"."product_tax_corrections" ("market_id", "confirmed_at", "id")
  WHERE "state" IN ('queued', 'running');

-- The drafts to remove when the next one is prepared.
CREATE INDEX "product_tax_corrections_market_id_draft_idx"
  ON "catalog"."product_tax_corrections" ("market_id", "created_at")
  WHERE "state" = 'draft';

-- No index on the item foreign keys to products and product_revisions: a published product and its
-- revisions are never deleted, so no delete looks items up by them.

-- A confirmed batch and its items are the record of a bulk publish: no role deletes them, a done
-- batch never changes, and what became of a product is written once. No batch becomes a draft
-- again. Only a draft can go, and only a draft gets items: the two-step code covers exactly the
-- items of its draft.
CREATE FUNCTION "catalog"."product_tax_correction_items_guard"() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  item "catalog"."product_tax_correction_items";
BEGIN
  IF TG_OP = 'DELETE' THEN item := OLD; ELSE item := NEW; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "catalog"."product_tax_corrections"
    WHERE "market_id" = item."market_id" AND "id" = item."correction_id" AND "state" = 'draft'
  ) THEN
    RAISE EXCEPTION 'catalog.product_tax_correction_items: only a draft gets or loses items'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN item;
END;
$$;
CREATE TRIGGER "product_tax_corrections_no_delete" BEFORE DELETE
  ON "catalog"."product_tax_corrections"
  FOR EACH ROW WHEN (OLD."state" <> 'draft') EXECUTE FUNCTION "catalog"."reject_mutation"();
CREATE TRIGGER "product_tax_corrections_done_no_update" BEFORE UPDATE
  ON "catalog"."product_tax_corrections"
  FOR EACH ROW WHEN (OLD."state" = 'done') EXECUTE FUNCTION "catalog"."reject_mutation"();
CREATE TRIGGER "product_tax_corrections_no_redraft" BEFORE UPDATE
  ON "catalog"."product_tax_corrections"
  FOR EACH ROW WHEN (OLD."state" <> 'draft' AND NEW."state" = 'draft')
  EXECUTE FUNCTION "catalog"."reject_mutation"();
CREATE TRIGGER "product_tax_corrections_no_truncate" BEFORE TRUNCATE
  ON "catalog"."product_tax_corrections"
  FOR EACH STATEMENT EXECUTE FUNCTION "catalog"."reject_mutation"();
CREATE TRIGGER "product_tax_correction_items_draft_only" BEFORE INSERT OR DELETE
  ON "catalog"."product_tax_correction_items"
  FOR EACH ROW EXECUTE FUNCTION "catalog"."product_tax_correction_items_guard"();
CREATE TRIGGER "product_tax_correction_items_settled_once" BEFORE UPDATE
  ON "catalog"."product_tax_correction_items"
  FOR EACH ROW WHEN (OLD."state" <> 'waiting'
    AND (OLD."state", OLD."attempts", OLD."skip_code", OLD."revision_id", OLD."handled_at")
      IS DISTINCT FROM
      (NEW."state", NEW."attempts", NEW."skip_code", NEW."revision_id", NEW."handled_at"))
  EXECUTE FUNCTION "catalog"."reject_mutation"();
CREATE TRIGGER "product_tax_correction_items_no_truncate" BEFORE TRUNCATE
  ON "catalog"."product_tax_correction_items"
  FOR EACH STATEMENT EXECUTE FUNCTION "catalog"."reject_mutation"();

-- Grants: the reason, the digest, the author and the lines are written once; only the progress
-- moves. DELETE reaches drafts only (the triggers above).
GRANT SELECT, INSERT, DELETE,
  UPDATE ("state", "confirmed_at", "finished_at", "lease_holder", "lease_expires_at", "version")
  ON TABLE "catalog"."product_tax_corrections" TO "mondapac_app";
GRANT SELECT, INSERT, DELETE,
  UPDATE ("state", "attempts", "skip_code", "revision_id", "handled_at", "seller_notified_at", "notice_attempts",
    "notice_next_attempt_at", "notice_failed_at")
  ON TABLE "catalog"."product_tax_correction_items" TO "mondapac_app";
