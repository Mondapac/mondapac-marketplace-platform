-- The limits of a certification type (certificate structure build brief 1.1b; data design
-- docs/design/data/certification.md 3.2, 3.3b): who can apply, how long a certificate may run, how
-- many days it must have left, when the seller is reminded, and the reviewer's extra checks, per
-- type revision. Three new columns and two new empty tables: no existing row is rewritten. NULL, an
-- empty array and no rows mean "no limit" and, for the reminders, the Market's own days, so a
-- revision saved before this migration behaves as it did.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- AlterTable
ALTER TABLE "certification"."certification_type_revisions" ADD COLUMN "max_validity_months" SMALLINT;
ALTER TABLE "certification"."certification_type_revisions" ADD COLUMN "min_days_left" SMALLINT;
ALTER TABLE "certification"."certification_type_revisions" ADD COLUMN "reminder_days" SMALLINT[] NOT NULL DEFAULT ARRAY[]::SMALLINT[];

-- CreateTable
CREATE TABLE "certification"."type_eligible_activities" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "type_revision_id" UUID NOT NULL,
    "activity_id" UUID NOT NULL,

    CONSTRAINT "type_eligible_activities_pkey" PRIMARY KEY ("market_id","type_revision_id","activity_id")
);

-- CreateTable
CREATE TABLE "certification"."type_review_checks" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "type_revision_id" UUID NOT NULL,
    "check_key" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "position" SMALLINT NOT NULL,

    CONSTRAINT "type_review_checks_pkey" PRIMARY KEY ("market_id","type_revision_id","check_key")
);

-- CreateIndex
CREATE UNIQUE INDEX "type_review_checks_market_id_type_revision_id_position_key" ON "certification"."type_review_checks"("market_id", "type_revision_id", "position");

-- AddForeignKey
ALTER TABLE "certification"."type_eligible_activities" ADD CONSTRAINT "type_eligible_activities_market_id_type_revision_id_fkey" FOREIGN KEY ("market_id", "type_revision_id") REFERENCES "certification"."certification_type_revisions"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "certification"."type_review_checks" ADD CONSTRAINT "type_review_checks_market_id_type_revision_id_fkey" FOREIGN KEY ("market_id", "type_revision_id") REFERENCES "certification"."certification_type_revisions"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- CHECK constraints, triggers and grants (database-designer): data design 3.2, 3.3b, 6.1 and 8.
-- The table holds a few rows per type, and every existing row passes (NULL, empty), so the CHECKs
-- are plain. reminder_days is stored largest first with no value twice: the expiry job reads the
-- largest as its first element.
ALTER TABLE "certification"."certification_type_revisions"
  ADD CONSTRAINT "certification_type_revisions_max_validity_months_check" CHECK ("max_validity_months" BETWEEN 1 AND 120),
  ADD CONSTRAINT "certification_type_revisions_min_days_left_check" CHECK ("min_days_left" BETWEEN 1 AND 365),
  ADD CONSTRAINT "certification_type_revisions_reminder_days_check" CHECK (
    cardinality("reminder_days") <= 6
    AND array_position("reminder_days", NULL) IS NULL
    AND 1 <= ALL ("reminder_days")
    AND 366 >= ALL ("reminder_days")
    AND ("reminder_days"[1] > "reminder_days"[2]) IS NOT FALSE
    AND ("reminder_days"[2] > "reminder_days"[3]) IS NOT FALSE
    AND ("reminder_days"[3] > "reminder_days"[4]) IS NOT FALSE
    AND ("reminder_days"[4] > "reminder_days"[5]) IS NOT FALSE
    AND ("reminder_days"[5] > "reminder_days"[6]) IS NOT FALSE),
  ADD CONSTRAINT "certification_type_revisions_limits_need_expiry_check" CHECK (
    "requires_expiry"
    OR ("max_validity_months" IS NULL AND "min_days_left" IS NULL AND cardinality("reminder_days") = 0));

ALTER TABLE "certification"."type_eligible_activities"
  ADD CONSTRAINT "type_eligible_activities_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "type_eligible_activities_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$');

ALTER TABLE "certification"."type_review_checks"
  ADD CONSTRAINT "type_review_checks_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "type_review_checks_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "type_review_checks_check_key_check" CHECK ("check_key" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "type_review_checks_position_check" CHECK ("position" BETWEEN 1 AND 6),
  ADD CONSTRAINT "type_review_checks_text_check" CHECK (
    char_length("text") BETWEEN 1 AND 200
    AND "text" = btrim("text")
    AND "text" !~ '[\u0001-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]');

-- Append-only (CE3): the trigger function of migration 1. Content only in the transaction that
-- inserts its revision (3.20): the guard function of 20261008201949.
CREATE TRIGGER "type_eligible_activities_no_update_delete"
  BEFORE UPDATE OR DELETE ON "certification"."type_eligible_activities"
  FOR EACH ROW EXECUTE FUNCTION "certification"."reject_mutation"();
CREATE TRIGGER "type_eligible_activities_no_truncate"
  BEFORE TRUNCATE ON "certification"."type_eligible_activities"
  FOR EACH STATEMENT EXECUTE FUNCTION "certification"."reject_mutation"();
CREATE TRIGGER "type_eligible_activities_revision_open"
  BEFORE INSERT ON "certification"."type_eligible_activities"
  FOR EACH ROW EXECUTE FUNCTION "certification"."revision_content_guard_insert"();
CREATE TRIGGER "type_review_checks_no_update_delete"
  BEFORE UPDATE OR DELETE ON "certification"."type_review_checks"
  FOR EACH ROW EXECUTE FUNCTION "certification"."reject_mutation"();
CREATE TRIGGER "type_review_checks_no_truncate"
  BEFORE TRUNCATE ON "certification"."type_review_checks"
  FOR EACH STATEMENT EXECUTE FUNCTION "certification"."reject_mutation"();
CREATE TRIGGER "type_review_checks_revision_open"
  BEFORE INSERT ON "certification"."type_review_checks"
  FOR EACH ROW EXECUTE FUNCTION "certification"."revision_content_guard_insert"();

-- Grants. The new columns are covered by the table-level SELECT and INSERT of the revisions.
GRANT SELECT, INSERT ON TABLE "certification"."type_eligible_activities" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "certification"."type_review_checks" TO "mondapac_app";
