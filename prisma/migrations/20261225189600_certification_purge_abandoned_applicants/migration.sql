-- The certificates and issuer requests of a seller whose application was purged before it was ever
-- approved (sellers design 8.4; data design certification 10.4). One mark table; the append-only guard of nine
-- tables becomes "deleted only for a marked seller", for every role as before; DELETE grants; one index.
-- No row is changed. Every lock is held to the end: SHARE ROW EXCLUSIVE for a trigger (CREATE OR REPLACE,
-- so reads go on), SHARE for the index. A lock that waits 5 s rolls all of it back.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "certification"."purged_sellers" (
    "seller_id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "purged_at" TIMESTAMPTZ(6) NOT NULL,
    "cause_event_id" UUID NOT NULL,

    CONSTRAINT "purged_sellers_pkey" PRIMARY KEY ("seller_id")
);

-- CreateIndex
CREATE INDEX "issuer_requests_market_id_seller_id_idx" ON "certification"."issuer_requests"("market_id", "seller_id");

-- Hand-written from here.
ALTER TABLE "certification"."purged_sellers"
  ADD CONSTRAINT "purged_sellers_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "purged_sellers_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$');

-- The mark lets everything of the seller be deleted, so it is refused for a seller with a certificate
-- that was ever approved, which only an approved seller can have (design 3.2: an approval needs the
-- seller's approved zones). It first waits for every new certificate or request of the seller that has not
-- committed yet (the lock below), so the deletes that follow see them. Every role.
CREATE FUNCTION "certification"."purged_sellers_guard"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'certification.purged_sellers/' || NEW."seller_id"::text, 0));
  IF EXISTS (
       SELECT 1 FROM "certification"."seller_certifications" c
        WHERE c."market_id" = NEW."market_id" AND c."seller_id" = NEW."seller_id"
          AND (c."approved_submission_id" IS NOT NULL
               OR c."status" IN ('approved', 'expired', 'revoked')
               OR EXISTS (
                 SELECT 1 FROM "certification"."seller_certification_submissions" s
                   JOIN "certification"."seller_submission_decisions" d
                     ON d."market_id" = s."market_id" AND d."submission_id" = s."id"
                  WHERE s."market_id" = c."market_id" AND s."seller_certification_id" = c."id"
                    AND d."outcome" = 'approved'))) THEN
    RAISE EXCEPTION 'certification.purged_sellers: the seller has a certificate that was approved'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "purged_sellers_never_approved" BEFORE INSERT ON "certification"."purged_sellers"
  FOR EACH ROW EXECUTE FUNCTION "certification"."purged_sellers_guard"();
CREATE TRIGGER "purged_sellers_no_update_delete" BEFORE UPDATE OR DELETE ON "certification"."purged_sellers"
  FOR EACH ROW EXECUTE FUNCTION "certification"."reject_mutation"();
CREATE TRIGGER "purged_sellers_no_truncate" BEFORE TRUNCATE ON "certification"."purged_sellers"
  FOR EACH STATEMENT EXECUTE FUNCTION "certification"."reject_mutation"();

-- A purged seller gets no new certificate and no new request. The shared lock is held to the commit: either
-- the mark waits for this row, or this statement waits for the purge and then sees the mark.
CREATE FUNCTION "certification"."never_after_purge"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock_shared(hashtextextended(
    'certification.purged_sellers/' || NEW."seller_id"::text, 0));
  IF EXISTS (
       SELECT 1 FROM "certification"."purged_sellers" p WHERE p."seller_id" = NEW."seller_id") THEN
    RAISE EXCEPTION 'certification.%: a purged seller gets no new row', TG_TABLE_NAME
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NULL;
END; $$;
CREATE TRIGGER "seller_certifications_never_after_purge" AFTER INSERT ON "certification"."seller_certifications"
  FOR EACH ROW EXECUTE FUNCTION "certification"."never_after_purge"();
CREATE TRIGGER "issuer_requests_never_after_purge" AFTER INSERT ON "certification"."issuer_requests"
  FOR EACH ROW EXECUTE FUNCTION "certification"."never_after_purge"();

-- The append-only guard of the rows a purge deletes: no UPDATE, and a DELETE only for a marked seller, for
-- every role. By the row's own seller, by its submission's, or by its certificate's.
CREATE FUNCTION "certification"."seller_row_guard"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' AND EXISTS (
       SELECT 1 FROM "certification"."purged_sellers" p
        WHERE p."seller_id" = OLD."seller_id" AND p."market_id" = OLD."market_id") THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'certification.%: append-only, % is not allowed', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END; $$;
CREATE FUNCTION "certification"."submission_row_guard"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' AND EXISTS (
       SELECT 1 FROM "certification"."seller_certification_submissions" s
         JOIN "certification"."purged_sellers" p
           ON p."seller_id" = s."seller_id" AND p."market_id" = s."market_id"
        WHERE s."market_id" = OLD."market_id" AND s."id" = OLD."submission_id") THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'certification.%: append-only, % is not allowed', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END; $$;
CREATE FUNCTION "certification"."certificate_row_guard"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' AND EXISTS (
       SELECT 1 FROM "certification"."seller_certifications" c
         JOIN "certification"."purged_sellers" p
           ON p."seller_id" = c."seller_id" AND p."market_id" = c."market_id"
        WHERE c."market_id" = OLD."market_id" AND c."id" = OLD."seller_certification_id") THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'certification.%: append-only, % is not allowed', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END; $$;

CREATE OR REPLACE TRIGGER "seller_certification_submissions_no_update_delete" BEFORE UPDATE OR DELETE ON "certification"."seller_certification_submissions"
  FOR EACH ROW EXECUTE FUNCTION "certification"."seller_row_guard"();
CREATE OR REPLACE TRIGGER "seller_submission_documents_no_update_delete" BEFORE UPDATE OR DELETE ON "certification"."seller_submission_documents"
  FOR EACH ROW EXECUTE FUNCTION "certification"."seller_row_guard"();
CREATE OR REPLACE TRIGGER "issuer_request_documents_no_update_delete" BEFORE UPDATE OR DELETE ON "certification"."issuer_request_documents"
  FOR EACH ROW EXECUTE FUNCTION "certification"."seller_row_guard"();
CREATE OR REPLACE TRIGGER "seller_submission_decisions_no_update_delete" BEFORE UPDATE OR DELETE ON "certification"."seller_submission_decisions"
  FOR EACH ROW EXECUTE FUNCTION "certification"."submission_row_guard"();
CREATE OR REPLACE TRIGGER "seller_submission_answers_no_update_delete" BEFORE UPDATE OR DELETE ON "certification"."seller_submission_answers"
  FOR EACH ROW EXECUTE FUNCTION "certification"."submission_row_guard"();
CREATE OR REPLACE TRIGGER "submission_review_checks_no_update_delete" BEFORE UPDATE OR DELETE ON "certification"."submission_review_checks"
  FOR EACH ROW EXECUTE FUNCTION "certification"."submission_row_guard"();
CREATE OR REPLACE TRIGGER "submission_scope_readings_no_update_delete" BEFORE UPDATE OR DELETE ON "certification"."submission_scope_readings"
  FOR EACH ROW EXECUTE FUNCTION "certification"."submission_row_guard"();
CREATE OR REPLACE TRIGGER "seller_issuer_confirmations_no_update_delete" BEFORE UPDATE OR DELETE ON "certification"."seller_issuer_confirmations"
  FOR EACH ROW EXECUTE FUNCTION "certification"."submission_row_guard"();
CREATE OR REPLACE TRIGGER "seller_certification_history_no_update_delete" BEFORE UPDATE OR DELETE ON "certification"."seller_certification_history"
  FOR EACH ROW EXECUTE FUNCTION "certification"."certificate_row_guard"();
CREATE TRIGGER "issuer_requests_delete_only_when_purged" BEFORE DELETE ON "certification"."issuer_requests"
  FOR EACH ROW EXECUTE FUNCTION "certification"."seller_row_guard"();

-- Grants (database-designer).
GRANT SELECT, INSERT ON TABLE "certification"."purged_sellers" TO "mondapac_app";
GRANT DELETE ON TABLE
  "certification"."issuer_requests",
  "certification"."seller_certification_submissions",
  "certification"."seller_submission_documents",
  "certification"."issuer_request_documents",
  "certification"."seller_submission_decisions",
  "certification"."seller_submission_answers",
  "certification"."submission_review_checks",
  "certification"."submission_scope_readings",
  "certification"."seller_issuer_confirmations",
  "certification"."seller_certification_history"
  TO "mondapac_app";
