-- Seller sign-up PR 0.6b (sellers design 8.4, ADR-0071): the purge of applications that were never
-- approved. Three mark tables, new DELETE grants in sellers, pricing and legal, and for every table that
-- gets one a trigger that refuses the application's DELETE unless the seller was marked as purged. A mark
-- is refused for a seller that is approved, waiting or being decided. Five indexes by seller. No row is
-- changed. Every lock is held to the end: SHARE ROW EXCLUSIVE for a new trigger, SHARE for an index, and
-- ACCESS EXCLUSIVE, which stops reads too, on pricing.regular_price_records and first_price_checks, whose
-- trigger is replaced. Deploy at a quiet time; a lock that waits 5 s rolls all of it back.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "pricing"."purged_sellers" (
    "seller_id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "purged_at" TIMESTAMPTZ(6) NOT NULL,
    "cause_event_id" UUID NOT NULL,

    CONSTRAINT "purged_sellers_pkey" PRIMARY KEY ("seller_id")
);

-- CreateTable
CREATE TABLE "legal"."purged_sellers" (
    "seller_id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "purged_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "purged_sellers_pkey" PRIMARY KEY ("seller_id")
);

-- CreateIndex
CREATE INDEX "offers_market_id_seller_id_idx" ON "catalog"."offers"("market_id", "seller_id");

-- CreateIndex
CREATE INDEX "price_series_market_id_seller_id_idx" ON "pricing"."price_series"("market_id", "seller_id");

-- CreateIndex
CREATE INDEX "cost_series_market_id_seller_id_idx" ON "pricing"."cost_series"("market_id", "seller_id");

-- CreateIndex
CREATE INDEX "first_price_checks_market_id_seller_id_idx" ON "pricing"."first_price_checks"("market_id", "seller_id");

-- CreateIndex
CREATE INDEX "admin_flags_market_id_seller_id_idx" ON "sellers"."admin_flags"("market_id", "seller_id");

-- CreateTable
CREATE TABLE "sellers"."purged_applications" (
    "seller_id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "purged_at" TIMESTAMPTZ(6) NOT NULL,
    "access_erased_at" TIMESTAMPTZ(6),

    CONSTRAINT "purged_applications_pkey" PRIMARY KEY ("seller_id")
);

-- Hand-written from here.
ALTER TABLE "sellers"."purged_applications"
  ADD CONSTRAINT "purged_applications_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "purged_applications_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "purged_applications_reason_check" CHECK ("reason" IN ('unfinished', 'rejected')),
  ADD CONSTRAINT "purged_applications_access_erased_at_check" CHECK ("access_erased_at" >= "purged_at");
ALTER TABLE "legal"."purged_sellers"
  ADD CONSTRAINT "purged_sellers_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "purged_sellers_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$');
ALTER TABLE "pricing"."purged_sellers"
  ADD CONSTRAINT "purged_sellers_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "purged_sellers_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$');

-- The purged sellers whose access identity has not erased yet: counted by every run of the job.
CREATE INDEX "purged_applications_market_id_purged_at_open_idx"
  ON "sellers"."purged_applications" ("market_id", "purged_at") WHERE "access_erased_at" IS NULL;

-- A mark lets everything of the seller be deleted, so it can be written only for a file that was never
-- approved and that nobody is deciding or waiting for. It locks the file, so no approval or submission
-- can run beside it. Every role.
CREATE FUNCTION "sellers"."purged_applications_guard"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM 1 FROM "sellers"."seller_files" f
    WHERE f."market_id" = NEW."market_id" AND f."seller_id" = NEW."seller_id"
      AND f."approved_revision_id" IS NULL AND f."decision_intent" IS NULL
    FOR NO KEY UPDATE;
  IF NOT FOUND
     OR EXISTS (
       SELECT 1 FROM "sellers"."business_file_revisions" r
        WHERE r."market_id" = NEW."market_id" AND r."seller_id" = NEW."seller_id"
          AND r."status" IN ('pending', 'approved', 'superseded')) THEN
    RAISE EXCEPTION 'sellers.purged_applications: the seller is approved, waiting or unknown'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "purged_applications_never_approved" BEFORE INSERT ON "sellers"."purged_applications"
  FOR EACH ROW EXECUTE FUNCTION "sellers"."purged_applications_guard"();

-- The application deletes a row of these tables only for a marked seller. The owner of the tables is
-- not held: a repair by hand (as mondapac_migrator; a superuser is a member of every role, so it is held
-- too) and the clean-up of a test are its own. The rows that go by a cascading
-- foreign key (review_checks, change_requests, change_request_marks, store_image_renditions) need no
-- grant of their own.
CREATE FUNCTION "sellers"."delete_only_when_purged"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF pg_has_role(current_user, 'mondapac_app', 'MEMBER') AND NOT EXISTS (
       SELECT 1 FROM "sellers"."purged_applications" p
        WHERE p."seller_id" = OLD."seller_id" AND p."market_id" = OLD."market_id") THEN
    RAISE EXCEPTION 'sellers.%: only the rows of a purged application are deleted', TG_TABLE_NAME
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN OLD;
END; $$;

-- AFTER, not BEFORE: an insert that waited for the purge's own delete sees the mark only then.
CREATE FUNCTION "sellers"."seller_files_never_after_purge"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "sellers"."purged_applications" p WHERE p."seller_id" = NEW."seller_id") THEN
    RAISE EXCEPTION 'sellers.seller_files: a purged seller gets no new file'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NULL;
END; $$;
CREATE TRIGGER "seller_files_never_after_purge" AFTER INSERT ON "sellers"."seller_files"
  FOR EACH ROW EXECUTE FUNCTION "sellers"."seller_files_never_after_purge"();

CREATE TRIGGER "admin_flags_delete_only_when_purged" BEFORE DELETE ON "sellers"."admin_flags"
  FOR EACH ROW EXECUTE FUNCTION "sellers"."delete_only_when_purged"();
CREATE TRIGGER "business_file_revisions_delete_only_when_purged" BEFORE DELETE ON "sellers"."business_file_revisions"
  FOR EACH ROW EXECUTE FUNCTION "sellers"."delete_only_when_purged"();
CREATE TRIGGER "buying_gate_states_delete_only_when_purged" BEFORE DELETE ON "sellers"."buying_gate_states"
  FOR EACH ROW EXECUTE FUNCTION "sellers"."delete_only_when_purged"();
CREATE TRIGGER "register_check_log_delete_only_when_purged" BEFORE DELETE ON "sellers"."register_check_log"
  FOR EACH ROW EXECUTE FUNCTION "sellers"."delete_only_when_purged"();
CREATE TRIGGER "register_checks_delete_only_when_purged" BEFORE DELETE ON "sellers"."register_checks"
  FOR EACH ROW EXECUTE FUNCTION "sellers"."delete_only_when_purged"();
CREATE TRIGGER "seller_activity_change_requests_delete_only_when_purged" BEFORE DELETE ON "sellers"."seller_activity_change_requests"
  FOR EACH ROW EXECUTE FUNCTION "sellers"."delete_only_when_purged"();
CREATE TRIGGER "seller_activity_requests_delete_only_when_purged" BEFORE DELETE ON "sellers"."seller_activity_requests"
  FOR EACH ROW EXECUTE FUNCTION "sellers"."delete_only_when_purged"();
CREATE TRIGGER "seller_admin_settings_delete_only_when_purged" BEFORE DELETE ON "sellers"."seller_admin_settings"
  FOR EACH ROW EXECUTE FUNCTION "sellers"."delete_only_when_purged"();
CREATE TRIGGER "seller_business_activity_changes_delete_only_when_purged" BEFORE DELETE ON "sellers"."seller_business_activity_changes"
  FOR EACH ROW EXECUTE FUNCTION "sellers"."delete_only_when_purged"();
CREATE TRIGGER "seller_cultures_delete_only_when_purged" BEFORE DELETE ON "sellers"."seller_cultures"
  FOR EACH ROW EXECUTE FUNCTION "sellers"."delete_only_when_purged"();
CREATE TRIGGER "seller_files_delete_only_when_purged" BEFORE DELETE ON "sellers"."seller_files"
  FOR EACH ROW EXECUTE FUNCTION "sellers"."delete_only_when_purged"();
CREATE TRIGGER "seller_order_alerts_delete_only_when_purged" BEFORE DELETE ON "sellers"."seller_order_alerts"
  FOR EACH ROW EXECUTE FUNCTION "sellers"."delete_only_when_purged"();
CREATE TRIGGER "seller_tax_profiles_delete_only_when_purged" BEFORE DELETE ON "sellers"."seller_tax_profiles"
  FOR EACH ROW EXECUTE FUNCTION "sellers"."delete_only_when_purged"();
CREATE TRIGGER "store_hours_delete_only_when_purged" BEFORE DELETE ON "sellers"."store_hours"
  FOR EACH ROW EXECUTE FUNCTION "sellers"."delete_only_when_purged"();
CREATE TRIGGER "store_profile_revisions_delete_only_when_purged" BEFORE DELETE ON "sellers"."store_profile_revisions"
  FOR EACH ROW EXECUTE FUNCTION "sellers"."delete_only_when_purged"();
CREATE TRIGGER "store_profiles_delete_only_when_purged" BEFORE DELETE ON "sellers"."store_profiles"
  FOR EACH ROW EXECUTE FUNCTION "sellers"."delete_only_when_purged"();
CREATE TRIGGER "store_status_periods_delete_only_when_purged" BEFORE DELETE ON "sellers"."store_status_periods"
  FOR EACH ROW EXECUTE FUNCTION "sellers"."delete_only_when_purged"();
CREATE TRIGGER "tax_registration_standings_delete_only_when_purged" BEFORE DELETE ON "sellers"."tax_registration_standings"
  FOR EACH ROW EXECUTE FUNCTION "sellers"."delete_only_when_purged"();

-- pricing: the three "never deleted" triggers become "deleted only for a purged seller", for every role
-- as before; price_series gets its first one, for the application. The mark is refused for a seller with
-- anything only an approved seller has: a Cost, a special price, or a regular price that was measured
-- against an anchor or held (pricing design 2.4).
CREATE FUNCTION "pricing"."purged_sellers_guard"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF EXISTS (
       SELECT 1 FROM "pricing"."cost_series" c
        WHERE c."market_id" = NEW."market_id" AND c."seller_id" = NEW."seller_id")
     OR EXISTS (
       SELECT 1 FROM "pricing"."price_series" s
         JOIN "pricing"."special_price_records" r
           ON r."market_id" = s."market_id" AND r."series_id" = s."id"
        WHERE s."market_id" = NEW."market_id" AND s."seller_id" = NEW."seller_id")
     OR EXISTS (
       SELECT 1 FROM "pricing"."price_series" s
         JOIN "pricing"."regular_price_records" r
           ON r."market_id" = s."market_id" AND r."series_id" = s."id"
        WHERE s."market_id" = NEW."market_id" AND s."seller_id" = NEW."seller_id"
          AND (r."anchor_record_id" IS NOT NULL OR r."status" <> 'accepted')) THEN
    RAISE EXCEPTION 'pricing.purged_sellers: the seller has prices of an approved seller'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "purged_sellers_never_selling" BEFORE INSERT ON "pricing"."purged_sellers"
  FOR EACH ROW EXECUTE FUNCTION "pricing"."purged_sellers_guard"();

CREATE FUNCTION "pricing"."regular_price_records_guard_delete"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT EXISTS (
       SELECT 1 FROM "pricing"."price_series" s
         JOIN "pricing"."purged_sellers" p
           ON p."seller_id" = s."seller_id" AND p."market_id" = s."market_id"
        WHERE s."market_id" = OLD."market_id" AND s."id" = OLD."series_id") THEN
    RAISE EXCEPTION 'pricing.%: append-only, % is not allowed', TG_TABLE_NAME, TG_OP
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN OLD;
END; $$;
CREATE FUNCTION "pricing"."first_price_checks_guard_delete"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT EXISTS (
       SELECT 1 FROM "pricing"."purged_sellers" p
        WHERE p."seller_id" = OLD."seller_id" AND p."market_id" = OLD."market_id") THEN
    RAISE EXCEPTION 'pricing.%: append-only, % is not allowed', TG_TABLE_NAME, TG_OP
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN OLD;
END; $$;
CREATE FUNCTION "pricing"."price_series_guard_delete"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF pg_has_role(current_user, 'mondapac_app', 'MEMBER') AND NOT EXISTS (
       SELECT 1 FROM "pricing"."purged_sellers" p
        WHERE p."seller_id" = OLD."seller_id" AND p."market_id" = OLD."market_id") THEN
    RAISE EXCEPTION 'pricing.price_series: only a series of a purged seller is deleted'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN OLD;
END; $$;

-- A first price that passed its check before the purge and commits after it.
CREATE FUNCTION "pricing"."price_series_never_after_purge"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "pricing"."purged_sellers" p WHERE p."seller_id" = NEW."seller_id") THEN
    RAISE EXCEPTION 'pricing.price_series: a purged seller gets no new price'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NULL;
END; $$;
CREATE TRIGGER "price_series_never_after_purge" AFTER INSERT ON "pricing"."price_series"
  FOR EACH ROW EXECUTE FUNCTION "pricing"."price_series_never_after_purge"();

DROP TRIGGER "regular_price_records_no_delete" ON "pricing"."regular_price_records";
CREATE TRIGGER "regular_price_records_no_delete" BEFORE DELETE ON "pricing"."regular_price_records"
  FOR EACH ROW EXECUTE FUNCTION "pricing"."regular_price_records_guard_delete"();
DROP TRIGGER "first_price_checks_no_delete" ON "pricing"."first_price_checks";
CREATE TRIGGER "first_price_checks_no_delete" BEFORE DELETE ON "pricing"."first_price_checks"
  FOR EACH ROW EXECUTE FUNCTION "pricing"."first_price_checks_guard_delete"();
CREATE TRIGGER "price_series_delete_only_when_purged" BEFORE DELETE ON "pricing"."price_series"
  FOR EACH ROW EXECUTE FUNCTION "pricing"."price_series_guard_delete"();

-- legal: an acceptance is evidence. It is deleted only for a seller legal has marked as purged.
CREATE FUNCTION "legal"."seller_acceptances_guard_delete"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF pg_has_role(current_user, 'mondapac_app', 'MEMBER') AND NOT EXISTS (
       SELECT 1 FROM "legal"."purged_sellers" p
        WHERE p."seller_id" = OLD."seller_id" AND p."market_id" = OLD."market_id") THEN
    RAISE EXCEPTION 'legal.seller_acceptances: only those of a purged seller are deleted'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN OLD;
END; $$;
CREATE TRIGGER "seller_acceptances_delete_only_when_purged" BEFORE DELETE ON "legal"."seller_acceptances"
  FOR EACH ROW EXECUTE FUNCTION "legal"."seller_acceptances_guard_delete"();

-- An acceptance recorded after legal's mark. One still uncommitted while legal purges is not seen here.
CREATE FUNCTION "legal"."seller_acceptances_never_after_purge"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "legal"."purged_sellers" p WHERE p."seller_id" = NEW."seller_id") THEN
    RAISE EXCEPTION 'legal.seller_acceptances: a purged seller accepts nothing'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NULL;
END; $$;
CREATE TRIGGER "seller_acceptances_never_after_purge" AFTER INSERT ON "legal"."seller_acceptances"
  FOR EACH ROW EXECUTE FUNCTION "legal"."seller_acceptances_never_after_purge"();

-- Grants (database-designer).
GRANT SELECT, INSERT ON TABLE "sellers"."purged_applications" TO "mondapac_app";
GRANT UPDATE ("access_erased_at") ON TABLE "sellers"."purged_applications" TO "mondapac_app";
GRANT DELETE ON TABLE
  "sellers"."admin_flags",
  "sellers"."business_file_revisions",
  "sellers"."buying_gate_states",
  "sellers"."register_check_log",
  "sellers"."register_checks",
  "sellers"."seller_activity_change_requests",
  "sellers"."seller_activity_requests",
  "sellers"."seller_admin_settings",
  "sellers"."seller_business_activity_changes",
  "sellers"."seller_cultures",
  "sellers"."seller_files",
  "sellers"."seller_order_alerts",
  "sellers"."seller_tax_profiles",
  "sellers"."store_hours",
  "sellers"."store_profile_revisions",
  "sellers"."store_profiles",
  "sellers"."store_status_periods",
  "sellers"."tax_registration_standings"
  TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "pricing"."purged_sellers" TO "mondapac_app";
GRANT DELETE ON TABLE
  "pricing"."price_series",
  "pricing"."regular_price_records",
  "pricing"."first_price_checks"
  TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "legal"."purged_sellers" TO "mondapac_app";
GRANT DELETE ON TABLE "legal"."seller_acceptances" TO "mondapac_app";
