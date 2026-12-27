-- Accounting PR 3.1: who looks after a dispute, what admins write on it, the reminders sent to its
-- sellers, and which emails about an order went to its buyer (for the evidence pack). Four new tables;
-- nothing that exists changes, so the release before this one keeps running beside it.
-- The foreign keys lock commission_payouts.dispute_cases for a moment: a row per dispute, a small table.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;

-- CreateTable
CREATE TABLE "commission_payouts"."dispute_owners" (
    "market_id" VARCHAR(8) NOT NULL,
    "dispute_id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "owner_account_id" UUID,
    "version" INTEGER NOT NULL,
    "changed_by" UUID NOT NULL,
    "changed_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "dispute_owners_pkey" PRIMARY KEY ("market_id","dispute_id")
);

-- CreateTable
CREATE TABLE "commission_payouts"."dispute_notes" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "dispute_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "seller_order_id" UUID,
    "author_account_id" UUID NOT NULL,
    "body_ciphertext" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "dispute_notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "commission_payouts"."dispute_reminders" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "dispute_id" UUID NOT NULL,
    "seller_order_id" UUID NOT NULL,
    "reminded_by" UUID NOT NULL,
    "reminded_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "dispute_reminders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications"."buyer_order_mails" (
    "event_id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "order_id" UUID NOT NULL,
    "seller_order_id" UUID,
    "kind" TEXT NOT NULL,
    "sent_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "buyer_order_mails_pkey" PRIMARY KEY ("event_id")
);

-- CreateIndex
CREATE INDEX "dispute_owners_market_id_owner_account_id_idx" ON "commission_payouts"."dispute_owners"("market_id", "owner_account_id");

-- CreateIndex
CREATE INDEX "dispute_notes_market_id_dispute_id_kind_created_at_idx" ON "commission_payouts"."dispute_notes"("market_id", "dispute_id", "kind", "created_at" DESC);

-- CreateIndex
CREATE INDEX "dispute_reminders_market_id_dispute_id_seller_order_id_remi_idx" ON "commission_payouts"."dispute_reminders"("market_id", "dispute_id", "seller_order_id", "reminded_at" DESC);

-- CreateIndex
CREATE INDEX "buyer_order_mails_market_id_order_id_sent_at_idx" ON "notifications"."buyer_order_mails"("market_id", "order_id", "sent_at");

-- AddForeignKey
ALTER TABLE "commission_payouts"."dispute_owners" ADD CONSTRAINT "dispute_owners_market_id_dispute_id_fkey" FOREIGN KEY ("market_id", "dispute_id") REFERENCES "commission_payouts"."dispute_cases"("market_id", "dispute_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "commission_payouts"."dispute_notes" ADD CONSTRAINT "dispute_notes_market_id_dispute_id_fkey" FOREIGN KEY ("market_id", "dispute_id") REFERENCES "commission_payouts"."dispute_cases"("market_id", "dispute_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "commission_payouts"."dispute_reminders" ADD CONSTRAINT "dispute_reminders_market_id_dispute_id_fkey" FOREIGN KEY ("market_id", "dispute_id") REFERENCES "commission_payouts"."dispute_cases"("market_id", "dispute_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written: scope and value checks (the tables are empty, so no NOT VALID step). A text is sealed
-- under the buyer's subject key; the database checks the sealed value's shape, so a text in clear is refused.
ALTER TABLE "commission_payouts"."dispute_owners"
  ADD CONSTRAINT "dispute_owners_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "dispute_owners_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "dispute_owners_version_check" CHECK ("version" >= 1);

ALTER TABLE "commission_payouts"."dispute_notes"
  ADD CONSTRAINT "dispute_notes_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "dispute_notes_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "dispute_notes_kind_check" CHECK (
    ("kind" = 'note' AND "seller_order_id" IS NULL)
    OR ("kind" = 'seller-answer' AND "seller_order_id" IS NOT NULL)),
  ADD CONSTRAINT "dispute_notes_body_ciphertext_check" CHECK (
    "body_ciphertext" ~ '^v[1-9][0-9]*\.[A-Za-z0-9_-]+$'
    AND char_length("body_ciphertext") BETWEEN 41 AND 16384);

ALTER TABLE "commission_payouts"."dispute_reminders"
  ADD CONSTRAINT "dispute_reminders_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "dispute_reminders_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$');

ALTER TABLE "notifications"."buyer_order_mails"
  ADD CONSTRAINT "buyer_order_mails_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "buyer_order_mails_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "buyer_order_mails_kind_check" CHECK (
    "kind" IN ('confirmation', 'accepted', 'ready', 'shipped', 'refund', 'cancelled'));

-- Hand-written: a note, an answer and a reminder are written once (the insert-only trigger function of
-- the ledger). They are evidence, so nobody may change what was recorded.
CREATE TRIGGER "dispute_notes_no_update" BEFORE UPDATE ON "commission_payouts"."dispute_notes"
  FOR EACH ROW EXECUTE FUNCTION "commission_payouts"."reject_mutation"();
CREATE TRIGGER "dispute_notes_no_delete" BEFORE DELETE ON "commission_payouts"."dispute_notes"
  FOR EACH ROW EXECUTE FUNCTION "commission_payouts"."reject_mutation"();
CREATE TRIGGER "dispute_notes_no_truncate" BEFORE TRUNCATE ON "commission_payouts"."dispute_notes"
  FOR EACH STATEMENT EXECUTE FUNCTION "commission_payouts"."reject_mutation"();
CREATE TRIGGER "dispute_reminders_no_update" BEFORE UPDATE ON "commission_payouts"."dispute_reminders"
  FOR EACH ROW EXECUTE FUNCTION "commission_payouts"."reject_mutation"();
CREATE TRIGGER "dispute_reminders_no_delete" BEFORE DELETE ON "commission_payouts"."dispute_reminders"
  FOR EACH ROW EXECUTE FUNCTION "commission_payouts"."reject_mutation"();
CREATE TRIGGER "dispute_reminders_no_truncate" BEFORE TRUNCATE ON "commission_payouts"."dispute_reminders"
  FOR EACH STATEMENT EXECUTE FUNCTION "commission_payouts"."reject_mutation"();

-- Hand-written: what was recorded about a mail never changes either (the function of the mail texts).
-- Deleting stays possible for the owner role: a later clean-up may remove old rows.
CREATE TRIGGER "buyer_order_mails_no_update" BEFORE UPDATE ON "notifications"."buyer_order_mails"
  FOR EACH ROW EXECUTE FUNCTION "notifications"."reject_mutation"();

-- Grants: the application inserts and reads; only the owner of a case ever changes.
GRANT SELECT, INSERT ON TABLE "commission_payouts"."dispute_owners" TO "mondapac_app";
GRANT UPDATE ("owner_account_id", "version", "changed_by", "changed_at")
  ON TABLE "commission_payouts"."dispute_owners" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "commission_payouts"."dispute_notes" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "commission_payouts"."dispute_reminders" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "notifications"."buyer_order_mails" TO "mondapac_app";

COMMIT;
