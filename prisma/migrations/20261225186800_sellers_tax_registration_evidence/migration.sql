-- Tax section PR 0.5 (ADR-0073 decisions 2.6, 2.7, 3.1, 3.3 and 10): an admin records or corrects a
-- seller's indirect-tax registration with evidence, a reason and a two-step code.
--
-- - a corrected period stays, marked as replaced, outside the no-overlap rule;
-- - the register's own answer and start date are kept, and every question to it is logged;
-- - whether a period is settled for one business number, with the first differing check's deadline;
-- - the draft a code covers, the change it became, and the evidence files.
--
-- Nothing is backfilled: a check stored before today keeps NULL, which is "not checked". The two
-- existing tables have one or two rows per seller; new columns are nullable without a default, and
-- their CHECKs are validated by 20261225186810. Deploy: a node older than this one cannot read a
-- seller with a replaced period, so no correction is made before every node runs this version.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- AlterTable
ALTER TABLE "sellers"."register_checks" ADD COLUMN "register_registered" BOOLEAN,
ADD COLUMN "register_registered_from" DATE,
ADD COLUMN "register_answer_at" TIMESTAMPTZ(6);

-- AlterTable
ALTER TABLE "sellers"."tax_registration_periods" ADD COLUMN "replaced_at" TIMESTAMPTZ(6),
ADD COLUMN "replaced_by_period_id" UUID;

-- CreateTable
CREATE TABLE "sellers"."register_check_log" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "identifier_index" BYTEA NOT NULL,
    "outcome" TEXT NOT NULL,
    "register_registered" BOOLEAN,
    "register_registered_from" DATE,
    "checked_at" TIMESTAMPTZ(6) NOT NULL,
    "checked_by_kind" TEXT NOT NULL,
    "checked_by_account_id" UUID,

    CONSTRAINT "register_check_log_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sellers"."tax_registration_standings" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "period_id" UUID NOT NULL,
    "identifier_index" BYTEA NOT NULL,
    "settled_at" TIMESTAMPTZ(6),
    "settled_by" TEXT,
    "confirmed_against" BOOLEAN,
    "differs_since" TIMESTAMPTZ(6),
    "deadline_at" TIMESTAMPTZ(6),
    "last_result" TEXT,
    "last_checked_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL,

    CONSTRAINT "tax_registration_standings_pkey" PRIMARY KEY ("market_id","seller_id","period_id")
);

-- CreateTable
CREATE TABLE "sellers"."tax_registration_drafts" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "target_period_id" UUID,
    "registered" BOOLEAN NOT NULL,
    "effective_from_local" DATE,
    "effective_zone" TEXT NOT NULL,
    "profile_version" INTEGER NOT NULL,
    "identifier_index" BYTEA,
    "standing_version" INTEGER NOT NULL,
    "register_checked_at" TIMESTAMPTZ(6),
    "orders_affected" INTEGER NOT NULL,
    "reason_ciphertext" TEXT NOT NULL,
    "evidence_file_ids" UUID[],
    "account_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "tax_registration_drafts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sellers"."tax_registration_changes" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "period_id" UUID NOT NULL,
    "replaced_period_id" UUID,
    "registered" BOOLEAN NOT NULL,
    "orders_affected" INTEGER NOT NULL,
    "reason_ciphertext" TEXT NOT NULL,
    "account_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "tax_registration_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sellers"."tax_evidence_files" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "change_id" UUID,
    "object_key" TEXT NOT NULL,
    "data_key_envelope" TEXT NOT NULL,
    "stored_sha256" BYTEA NOT NULL,
    "media_type" TEXT NOT NULL,
    "byte_size" INTEGER NOT NULL,
    "uploaded_by" UUID NOT NULL,
    "uploaded_at" TIMESTAMPTZ(6) NOT NULL,
    "purged_at" TIMESTAMPTZ(6),

    CONSTRAINT "tax_evidence_files_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "register_check_log_market_id_seller_id_checked_at_idx" ON "sellers"."register_check_log"("market_id", "seller_id", "checked_at");

-- CreateIndex
CREATE INDEX "tax_registration_drafts_market_id_created_at_idx" ON "sellers"."tax_registration_drafts"("market_id", "created_at");

-- CreateIndex
CREATE INDEX "tax_registration_drafts_market_id_seller_id_idx" ON "sellers"."tax_registration_drafts"("market_id", "seller_id");

-- CreateIndex
CREATE INDEX "tax_registration_changes_market_id_seller_id_created_at_idx" ON "sellers"."tax_registration_changes"("market_id", "seller_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "tax_registration_changes_market_id_seller_id_id_key" ON "sellers"."tax_registration_changes"("market_id", "seller_id", "id");

-- CreateIndex
CREATE INDEX "tax_evidence_files_market_id_seller_id_change_id_idx" ON "sellers"."tax_evidence_files"("market_id", "seller_id", "change_id");

-- CreateIndex
CREATE UNIQUE INDEX "tax_evidence_files_market_id_object_key_key" ON "sellers"."tax_evidence_files"("market_id", "object_key");

-- AddForeignKey
ALTER TABLE "sellers"."register_check_log" ADD CONSTRAINT "register_check_log_market_id_seller_id_fkey" FOREIGN KEY ("market_id", "seller_id") REFERENCES "sellers"."seller_files"("market_id", "seller_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sellers"."tax_registration_standings" ADD CONSTRAINT "tax_registration_standings_market_id_seller_id_fkey" FOREIGN KEY ("market_id", "seller_id") REFERENCES "sellers"."seller_tax_profiles"("market_id", "seller_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sellers"."tax_registration_drafts" ADD CONSTRAINT "tax_registration_drafts_market_id_seller_id_fkey" FOREIGN KEY ("market_id", "seller_id") REFERENCES "sellers"."seller_tax_profiles"("market_id", "seller_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sellers"."tax_registration_changes" ADD CONSTRAINT "tax_registration_changes_market_id_seller_id_fkey" FOREIGN KEY ("market_id", "seller_id") REFERENCES "sellers"."seller_tax_profiles"("market_id", "seller_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sellers"."tax_evidence_files" ADD CONSTRAINT "tax_evidence_files_market_id_seller_id_fkey" FOREIGN KEY ("market_id", "seller_id") REFERENCES "sellers"."seller_tax_profiles"("market_id", "seller_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sellers"."tax_evidence_files" ADD CONSTRAINT "tax_evidence_files_market_id_seller_id_change_id_fkey" FOREIGN KEY ("market_id", "seller_id", "change_id") REFERENCES "sellers"."tax_registration_changes"("market_id", "seller_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- Hand-written: Prisma does not emit NOT NULL for a scalar list.
ALTER TABLE "sellers"."tax_registration_drafts" ALTER COLUMN "evidence_file_ids" SET NOT NULL;

-- Hand-written: the files no change took, for the purge (Prisma does not model a partial index).
CREATE INDEX "tax_evidence_files_market_id_uploaded_at_unused_idx"
  ON "sellers"."tax_evidence_files"("market_id", "uploaded_at") WHERE "change_id" IS NULL;

-- Hand-written: the register's date only beside its yes, and an answer only with its time. The answer
-- counts only while that time is the time of the check: an older node replaces the check during the
-- roll-out and leaves these columns behind, so the CHECK must not tie them to the outcome.
ALTER TABLE "sellers"."register_checks"
  ADD CONSTRAINT "register_checks_register_registered_check" CHECK (
    ("register_registered" IS NULL OR "register_answer_at" IS NOT NULL)
    AND ("register_registered_from" IS NULL OR "register_registered" IS TRUE)) NOT VALID;

-- Hand-written: replaced once, by another period, both columns together.
ALTER TABLE "sellers"."tax_registration_periods"
  ADD CONSTRAINT "tax_registration_periods_replaced_check" CHECK (
    ("replaced_at" IS NULL) = ("replaced_by_period_id" IS NULL)
    AND ("replaced_by_period_id" IS NULL OR "replaced_by_period_id" <> "id")) NOT VALID;

-- Hand-written: the no-overlap rule of the periods that count. The new constraint is there before the
-- old one goes, so the table is never without one; it is built under the table's lock, on one or two
-- rows per seller.
ALTER TABLE "sellers"."tax_registration_periods"
  ADD CONSTRAINT "tax_registration_periods_no_overlap_excl_v2" EXCLUDE USING gist (
    "market_id" WITH =, "seller_id" WITH =,
    tstzrange("valid_from", "valid_to", '[)') WITH &&) WHERE ("replaced_at" IS NULL);
ALTER TABLE "sellers"."tax_registration_periods"
  DROP CONSTRAINT "tax_registration_periods_no_overlap_excl";
ALTER TABLE "sellers"."tax_registration_periods"
  RENAME CONSTRAINT "tax_registration_periods_no_overlap_excl_v2" TO "tax_registration_periods_no_overlap_excl";

-- Hand-written: a replaced period never changes again, and a period that has started is never deleted
-- (ADR-0073 decision 10.5), for every role. What an update may touch at all is in the grants.
CREATE FUNCTION "sellers"."tax_registration_periods_guard"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."valid_from" <= statement_timestamp() OR OLD."replaced_at" IS NOT NULL THEN
      RAISE EXCEPTION 'sellers.tax_registration_periods: a period that has started is not deleted'
        USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD."replaced_at" IS NOT NULL THEN
    RAISE EXCEPTION 'sellers.tax_registration_periods: a replaced period does not change'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "tax_registration_periods_guard" BEFORE UPDATE OR DELETE
  ON "sellers"."tax_registration_periods"
  FOR EACH ROW EXECUTE FUNCTION "sellers"."tax_registration_periods_guard"();

-- Hand-written: CHECKs of the new tables.
ALTER TABLE "sellers"."register_check_log"
  ADD CONSTRAINT "register_check_log_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "register_check_log_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "register_check_log_identifier_index_check" CHECK (octet_length("identifier_index") = 32),
  ADD CONSTRAINT "register_check_log_outcome_check" CHECK (
    "outcome" IN ('active', 'not-found', 'cancelled', 'unavailable')),
  ADD CONSTRAINT "register_check_log_register_registered_check" CHECK (
    ("register_registered" IS NULL OR "outcome" = 'active')
    AND ("register_registered_from" IS NULL OR "register_registered" IS TRUE)),
  ADD CONSTRAINT "register_check_log_checked_by_check" CHECK (
    "checked_by_kind" IN ('seller', 'reviewer', 'job')
    AND ("checked_by_kind" = 'job') = ("checked_by_account_id" IS NULL));

ALTER TABLE "sellers"."tax_registration_standings"
  ADD CONSTRAINT "tax_registration_standings_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "tax_registration_standings_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "tax_registration_standings_identifier_index_check" CHECK (octet_length("identifier_index") = 32),
  ADD CONSTRAINT "tax_registration_standings_settled_check" CHECK (
    ("settled_at" IS NULL) = ("settled_by" IS NULL)
    AND ("settled_by" IS NULL OR "settled_by" IN ('register', 'admin'))
    AND ("confirmed_against" IS NULL OR "settled_by" IS NOT DISTINCT FROM 'admin')),
  ADD CONSTRAINT "tax_registration_standings_deadline_check" CHECK (
    ("differs_since" IS NULL) = ("deadline_at" IS NULL)
    AND ("deadline_at" IS NULL OR "deadline_at" >= "differs_since")),
  ADD CONSTRAINT "tax_registration_standings_last_check" CHECK (
    ("last_result" IS NULL) = ("last_checked_at" IS NULL)
    AND ("last_result" IS NULL OR "last_result" IN ('matches', 'differs', 'not-checked'))),
  ADD CONSTRAINT "tax_registration_standings_version_check" CHECK ("version" >= 1);

-- A confirmation and a correction name their period. The reason is at most 500 characters: the bound
-- of the change-request note (20261225186700).
ALTER TABLE "sellers"."tax_registration_drafts"
  ADD CONSTRAINT "tax_registration_drafts_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "tax_registration_drafts_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "tax_registration_drafts_kind_check" CHECK (
    "kind" IN ('first', 'change', 'correct', 'confirm')
    AND ("kind" IN ('correct', 'confirm')) = ("target_period_id" IS NOT NULL)
    AND ("kind" <> 'confirm' OR ("identifier_index" IS NOT NULL AND "effective_from_local" IS NULL
      AND "orders_affected" = 0))),
  ADD CONSTRAINT "tax_registration_drafts_effective_from_check" CHECK (
    "effective_from_local" IS NULL OR "effective_from_local" >= DATE '1970-01-01'),
  ADD CONSTRAINT "tax_registration_drafts_effective_zone_check" CHECK (
    "effective_zone" ~ '^[A-Za-z][A-Za-z0-9_+-]*(/[A-Za-z0-9_+-]+){0,2}$'
    AND char_length("effective_zone") <= 64),
  ADD CONSTRAINT "tax_registration_drafts_profile_version_check" CHECK ("profile_version" >= 1),
  ADD CONSTRAINT "tax_registration_drafts_standing_version_check" CHECK ("standing_version" >= 0),
  ADD CONSTRAINT "tax_registration_drafts_identifier_index_check" CHECK (octet_length("identifier_index") = 32),
  ADD CONSTRAINT "tax_registration_drafts_orders_affected_check" CHECK ("orders_affected" >= 0),
  ADD CONSTRAINT "tax_registration_drafts_reason_ciphertext_check" CHECK (
    "reason_ciphertext" ~ '^v[1-9][0-9]*\.[A-Za-z0-9_-]+$'
    AND char_length("reason_ciphertext") BETWEEN 41 AND 4096),
  ADD CONSTRAINT "tax_registration_drafts_evidence_check" CHECK (
    cardinality("evidence_file_ids") BETWEEN 1 AND 5);

ALTER TABLE "sellers"."tax_registration_changes"
  ADD CONSTRAINT "tax_registration_changes_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "tax_registration_changes_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "tax_registration_changes_kind_check" CHECK (
    "kind" IN ('first', 'change', 'correct', 'confirm')
    AND ("kind" = 'correct') = ("replaced_period_id" IS NOT NULL)),
  ADD CONSTRAINT "tax_registration_changes_orders_affected_check" CHECK ("orders_affected" >= 0),
  ADD CONSTRAINT "tax_registration_changes_reason_ciphertext_check" CHECK (
    "reason_ciphertext" ~ '^v[1-9][0-9]*\.[A-Za-z0-9_-]+$'
    AND char_length("reason_ciphertext") BETWEEN 41 AND 4096);

ALTER TABLE "sellers"."tax_evidence_files"
  ADD CONSTRAINT "tax_evidence_files_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "tax_evidence_files_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "tax_evidence_files_object_key_check" CHECK (
    "object_key" = 'sellers/tax-evidence/' || "seller_id"::text || '/' || "id"::text),
  ADD CONSTRAINT "tax_evidence_files_data_key_envelope_check" CHECK (
    "data_key_envelope" ~ '^v[1-9][0-9]*\.[A-Za-z0-9_-]+$'
    AND char_length("data_key_envelope") BETWEEN 41 AND 512),
  ADD CONSTRAINT "tax_evidence_files_stored_sha256_check" CHECK (octet_length("stored_sha256") = 32),
  ADD CONSTRAINT "tax_evidence_files_media_type_check" CHECK (
    "media_type" IN ('application/pdf', 'image/jpeg')),
  ADD CONSTRAINT "tax_evidence_files_byte_size_check" CHECK ("byte_size" BETWEEN 1 AND 20971520),
  ADD CONSTRAINT "tax_evidence_files_purged_at_check" CHECK (
    "purged_at" IS NULL OR "change_id" IS NOT NULL);

-- Hand-written: what an admin recorded and what the register answered are never rewritten, for every
-- role; the file of a change stays with it.
CREATE FUNCTION "sellers"."tax_registration_reject_mutation"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION '%.%: % is not allowed', TG_TABLE_SCHEMA, TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END; $$;
CREATE TRIGGER "tax_registration_changes_no_update_delete" BEFORE UPDATE OR DELETE
  ON "sellers"."tax_registration_changes"
  FOR EACH ROW EXECUTE FUNCTION "sellers"."tax_registration_reject_mutation"();
CREATE TRIGGER "tax_registration_changes_no_truncate" BEFORE TRUNCATE
  ON "sellers"."tax_registration_changes"
  FOR EACH STATEMENT EXECUTE FUNCTION "sellers"."tax_registration_reject_mutation"();
-- The log goes with the file of an abandoned applicant (docs/design/data/sellers.md 10.2), so a delete
-- is left to the grants: the application has none today.
CREATE TRIGGER "register_check_log_no_update" BEFORE UPDATE
  ON "sellers"."register_check_log"
  FOR EACH ROW EXECUTE FUNCTION "sellers"."tax_registration_reject_mutation"();
CREATE TRIGGER "register_check_log_no_truncate" BEFORE TRUNCATE
  ON "sellers"."register_check_log"
  FOR EACH STATEMENT EXECUTE FUNCTION "sellers"."tax_registration_reject_mutation"();
CREATE TRIGGER "tax_evidence_files_no_truncate" BEFORE TRUNCATE
  ON "sellers"."tax_evidence_files"
  FOR EACH STATEMENT EXECUTE FUNCTION "sellers"."tax_registration_reject_mutation"();
CREATE TRIGGER "tax_evidence_files_attached_stay" BEFORE DELETE
  ON "sellers"."tax_evidence_files"
  FOR EACH ROW WHEN (OLD."change_id" IS NOT NULL)
  EXECUTE FUNCTION "sellers"."tax_registration_reject_mutation"();
CREATE TRIGGER "tax_evidence_files_keep_change" BEFORE UPDATE
  ON "sellers"."tax_evidence_files"
  FOR EACH ROW WHEN (
    (OLD."change_id" IS NOT NULL AND NEW."change_id" IS DISTINCT FROM OLD."change_id")
    OR (OLD."purged_at" IS NOT NULL AND NEW."purged_at" IS DISTINCT FROM OLD."purged_at"))
  EXECUTE FUNCTION "sellers"."tax_registration_reject_mutation"();

-- Grants (database-designer), to mondapac_app only.
GRANT UPDATE ("replaced_at", "replaced_by_period_id")
  ON TABLE "sellers"."tax_registration_periods" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "sellers"."register_check_log" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("identifier_index", "settled_at", "settled_by", "confirmed_against",
  "differs_since", "deadline_at", "last_result", "last_checked_at", "version")
  ON TABLE "sellers"."tax_registration_standings" TO "mondapac_app";
GRANT SELECT, INSERT, DELETE ON TABLE "sellers"."tax_registration_drafts" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "sellers"."tax_registration_changes" TO "mondapac_app";
GRANT SELECT, INSERT, DELETE, UPDATE ("change_id", "purged_at")
  ON TABLE "sellers"."tax_evidence_files" TO "mondapac_app";
