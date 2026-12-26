-- Seller sign-up PR 2.3 (ADR-0071 decision 1): a reviewer may ask for changes. First of the two
-- releases: the new end of an onboarding revision (`changes-requested`), the request with its
-- marks, and the pointer of the file to the request that is open. Nothing writes them yet; every
-- node can read them after this release.
--
-- seller_files and business_file_revisions are not new: the pointer is nullable without a default
-- (no rewrite), and each constraint is added NOT VALID and then validated (data design 9.3).
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- AlterTable
ALTER TABLE "sellers"."seller_files" ADD COLUMN     "changes_revision_id" UUID;

-- CreateTable
CREATE TABLE "sellers"."change_requests" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "revision_id" UUID NOT NULL,
    "requested_by_account_id" UUID NOT NULL,
    "requested_at" TIMESTAMPTZ(6) NOT NULL,
    "extra_submission_window_at" TIMESTAMPTZ(6),

    CONSTRAINT "change_requests_pkey" PRIMARY KEY ("market_id","revision_id")
);

-- CreateTable
CREATE TABLE "sellers"."change_request_marks" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "revision_id" UUID NOT NULL,
    "part_code" TEXT NOT NULL,
    "reason_code" TEXT NOT NULL,
    "note_ciphertext" TEXT,

    CONSTRAINT "change_request_marks_pkey" PRIMARY KEY ("market_id","revision_id","part_code")
);

-- CreateIndex
CREATE UNIQUE INDEX "change_requests_market_id_seller_id_revision_id_key" ON "sellers"."change_requests"("market_id", "seller_id", "revision_id");

-- AddForeignKey
ALTER TABLE "sellers"."seller_files" ADD CONSTRAINT "seller_files_market_id_seller_id_changes_revision_id_fkey" FOREIGN KEY ("market_id", "seller_id", "changes_revision_id") REFERENCES "sellers"."business_file_revisions"("market_id", "seller_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT NOT VALID;
ALTER TABLE "sellers"."seller_files" VALIDATE CONSTRAINT "seller_files_market_id_seller_id_changes_revision_id_fkey";

-- AddForeignKey
ALTER TABLE "sellers"."change_requests" ADD CONSTRAINT "change_requests_market_id_seller_id_revision_id_fkey" FOREIGN KEY ("market_id", "seller_id", "revision_id") REFERENCES "sellers"."business_file_revisions"("market_id", "seller_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sellers"."change_request_marks" ADD CONSTRAINT "change_request_marks_market_id_seller_id_revision_id_fkey" FOREIGN KEY ("market_id", "seller_id", "revision_id") REFERENCES "sellers"."change_requests"("market_id", "seller_id", "revision_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- Hand-written: the status list with its new end, which only an application (kind onboarding) can
-- have. The new list is added before the old one is dropped, so the column is never without one.
ALTER TABLE "sellers"."business_file_revisions"
  ADD CONSTRAINT "business_file_revisions_status_check_v2" CHECK (
    "status" IN ('pending', 'approved', 'rejected', 'withdrawn', 'superseded', 'changes-requested')
    AND ("status" <> 'changes-requested' OR "kind" = 'onboarding')) NOT VALID;
ALTER TABLE "sellers"."business_file_revisions" VALIDATE CONSTRAINT "business_file_revisions_status_check_v2";
ALTER TABLE "sellers"."business_file_revisions" DROP CONSTRAINT "business_file_revisions_status_check";
ALTER TABLE "sellers"."business_file_revisions"
  RENAME CONSTRAINT "business_file_revisions_status_check_v2" TO "business_file_revisions_status_check";

-- Hand-written: an approved file has no open request.
ALTER TABLE "sellers"."seller_files"
  ADD CONSTRAINT "seller_files_changes_revision_id_check" CHECK (
    "changes_revision_id" IS NULL OR "approved_revision_id" IS NULL) NOT VALID;
ALTER TABLE "sellers"."seller_files" VALIDATE CONSTRAINT "seller_files_changes_revision_id_check";

-- Hand-written: new tables, so nothing here is NOT VALID. The note is at most 500 characters, so at
-- most 2,000 plaintext bytes, about 2,700 characters in the v1 envelope; the bound is the next power
-- of two (data design 4.5).
ALTER TABLE "sellers"."change_requests"
  ADD CONSTRAINT "change_requests_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "change_requests_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$');
ALTER TABLE "sellers"."change_request_marks"
  ADD CONSTRAINT "change_request_marks_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "change_request_marks_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "change_request_marks_part_code_check" CHECK ("part_code" ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
  ADD CONSTRAINT "change_request_marks_reason_code_check" CHECK ("reason_code" ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
  ADD CONSTRAINT "change_request_marks_note_ciphertext_check" CHECK (
    "note_ciphertext" ~ '^v[1-9][0-9]*\.[A-Za-z0-9_-]+$'
    AND char_length("note_ciphertext") BETWEEN 41 AND 4096);

-- Hand-written partial index (9.5), invisible to Prisma: the few files with an open request, for
-- the "Changes needed" tab and its count.
CREATE INDEX "seller_files_market_id_seller_id_changes_idx" ON "sellers"."seller_files" ("market_id", "seller_id") WHERE "changes_revision_id" IS NOT NULL;

-- Grants to mondapac_app only: a request and its marks never change; only the window that got the
-- request's one extra submission is written later, once. Rows go with their revision (cascade).
GRANT SELECT, INSERT, UPDATE ("extra_submission_window_at") ON TABLE "sellers"."change_requests" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "sellers"."change_request_marks" TO "mondapac_app";
