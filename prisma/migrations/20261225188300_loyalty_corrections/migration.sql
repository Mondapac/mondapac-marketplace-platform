-- Marketing plan PR 6.6: points an admin corrects by hand, the limits of that, and the level of the
-- warning about what is owed. Additive: `loyalty.enabled` is off and no version of the program is
-- published, so every table it touches is empty or nearly so; the running version writes no correction.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- Hand-written: in the order every unit takes them.
LOCK TABLE "loyalty"."accounts" IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE "loyalty"."point_entries" IN ACCESS EXCLUSIVE MODE;

-- AlterTable
ALTER TABLE "loyalty"."point_entries" ADD COLUMN     "correction_id" UUID;

-- CreateTable
CREATE TABLE "loyalty"."point_corrections" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "account_id" UUID NOT NULL,
    "points" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "note" VARCHAR(500),
    "request_key" UUID NOT NULL,
    "month" DATE NOT NULL,
    "by_account_id" UUID NOT NULL,
    "system_request_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "point_corrections_pkey" PRIMARY KEY ("market_id","id")
);

-- CreateTable
CREATE TABLE "loyalty"."correction_months" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "admin_account_id" UUID NOT NULL,
    "month" DATE NOT NULL,
    "points" BIGINT NOT NULL,

    CONSTRAINT "correction_months_pkey" PRIMARY KEY ("market_id","admin_account_id","month")
);

-- CreateTable
CREATE TABLE "loyalty"."liability_alerts" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "level_minor" BIGINT,
    "set_at" TIMESTAMPTZ(6) NOT NULL,
    "set_by_account_id" UUID NOT NULL,

    CONSTRAINT "liability_alerts_pkey" PRIMARY KEY ("market_id","version")
);

-- CreateIndex
CREATE INDEX "point_corrections_market_id_account_id_month_idx" ON "loyalty"."point_corrections"("market_id", "account_id", "month");

-- CreateIndex
CREATE UNIQUE INDEX "point_corrections_market_id_id_account_id_key" ON "loyalty"."point_corrections"("market_id", "id", "account_id");

-- CreateIndex
CREATE UNIQUE INDEX "point_corrections_market_id_account_id_request_key_key" ON "loyalty"."point_corrections"("market_id", "account_id", "request_key");

-- CreateIndex
CREATE INDEX "point_entries_market_id_recorded_at_idx" ON "loyalty"."point_entries"("market_id", "recorded_at");

-- AddForeignKey
ALTER TABLE "loyalty"."point_entries" ADD CONSTRAINT "point_entries_market_id_correction_id_account_id_fkey" FOREIGN KEY ("market_id", "correction_id", "account_id") REFERENCES "loyalty"."point_corrections"("market_id", "id", "account_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "loyalty"."point_corrections" ADD CONSTRAINT "point_corrections_market_id_account_id_fkey" FOREIGN KEY ("market_id", "account_id") REFERENCES "loyalty"."accounts"("market_id", "account_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written: scope and shape checks.
ALTER TABLE "loyalty"."point_corrections"
  ADD CONSTRAINT "point_corrections_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "point_corrections_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "point_corrections_points_check" CHECK (
    "points" <> 0 AND "points" BETWEEN -1000000 AND 1000000),
  ADD CONSTRAINT "point_corrections_reason_check" CHECK (
    "reason" IN ('MISSING_POINTS', 'WRONG_POINTS', 'SERVICE_PROBLEM', 'MISUSE', 'OTHER')),
  ADD CONSTRAINT "point_corrections_note_check" CHECK ("note" <> ''),
  ADD CONSTRAINT "point_corrections_month_check" CHECK (EXTRACT(DAY FROM "month") = 1);

ALTER TABLE "loyalty"."correction_months"
  ADD CONSTRAINT "correction_months_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "correction_months_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "correction_months_month_check" CHECK (EXTRACT(DAY FROM "month") = 1),
  ADD CONSTRAINT "correction_months_points_check" CHECK ("points" >= 0);

ALTER TABLE "loyalty"."liability_alerts"
  ADD CONSTRAINT "liability_alerts_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "liability_alerts_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "liability_alerts_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "liability_alerts_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "liability_alerts_level_check" CHECK ("level_minor" > 0);

-- Hand-written: a CORRECTION has a source of its own, so with the unique key of the entries each
-- correction moves points once. The account itself is the source of an EXPIRY only.
ALTER TABLE "loyalty"."point_entries"
  DROP CONSTRAINT "point_entries_source_check",
  ADD CONSTRAINT "point_entries_source_check" CHECK (
    ("source_kind" = 'SELLER_ORDER' AND "kind" IN ('PENDING', 'FINAL', 'REVERSAL')
      AND "seller_order_id" IS NOT NULL AND "source_id" = "seller_order_id"
      AND "order_id" IS NOT NULL AND "program_version" IS NOT NULL AND "rate" IS NOT NULL
      AND ("plan_id" IS NULL) = ("plan_key" IS NULL)
      AND (("kind" = 'REVERSAL') = ("source_step" > 0)) AND "source_step" >= 0
      AND "redemption_id" IS NULL AND "award_id" IS NULL AND "correction_id" IS NULL)
    OR ("seller_order_id" IS NULL AND "order_id" IS NULL AND "program_version" IS NULL
      AND "plan_id" IS NULL AND "plan_key" IS NULL AND "rate" IS NULL
      AND (("source_kind" = 'REDEMPTION' AND "kind" = 'SPEND'
          AND "redemption_id" IS NOT NULL AND "source_id" = "redemption_id"
          AND "award_id" IS NULL AND "correction_id" IS NULL
          AND (("source_step" = 0 AND "available_delta" < 0)
            OR ("source_step" = 1 AND "available_delta" > 0)))
        OR ("source_kind" = 'ACTIVITY' AND "kind" IN ('PENDING', 'FINAL', 'REVERSAL')
          AND "award_id" IS NOT NULL AND "source_id" = "award_id"
          AND "redemption_id" IS NULL AND "correction_id" IS NULL
          AND "source_step" = (CASE WHEN "kind" = 'REVERSAL'
            THEN - ("pending_delta" + "available_delta") ELSE 0 END))
        OR ("source_kind" = 'CORRECTION' AND "kind" = 'CORRECTION'
          AND "correction_id" IS NOT NULL AND "source_id" = "correction_id" AND "source_step" = 0
          AND "redemption_id" IS NULL AND "award_id" IS NULL)
        OR ("source_kind" = 'ACCOUNT' AND "kind" = 'EXPIRY'
          AND "source_id" = "account_id" AND "source_step" = "seq"
          AND "redemption_id" IS NULL AND "award_id" IS NULL AND "correction_id" IS NULL))));

-- Hand-written: what is never changed or removed, whoever asks.
CREATE TRIGGER "point_corrections_no_delete" BEFORE DELETE ON "loyalty"."point_corrections"
  FOR EACH ROW EXECUTE FUNCTION "loyalty"."reject_mutation"();
CREATE TRIGGER "point_corrections_no_truncate" BEFORE TRUNCATE ON "loyalty"."point_corrections"
  FOR EACH STATEMENT EXECUTE FUNCTION "loyalty"."reject_mutation"();
CREATE TRIGGER "correction_months_no_delete" BEFORE DELETE ON "loyalty"."correction_months"
  FOR EACH ROW EXECUTE FUNCTION "loyalty"."reject_mutation"();
CREATE TRIGGER "correction_months_no_truncate" BEFORE TRUNCATE ON "loyalty"."correction_months"
  FOR EACH STATEMENT EXECUTE FUNCTION "loyalty"."reject_mutation"();
CREATE TRIGGER "liability_alerts_no_change" BEFORE UPDATE OR DELETE ON "loyalty"."liability_alerts"
  FOR EACH ROW EXECUTE FUNCTION "loyalty"."reject_mutation"();
CREATE TRIGGER "liability_alerts_no_truncate" BEFORE TRUNCATE ON "loyalty"."liability_alerts"
  FOR EACH STATEMENT EXECUTE FUNCTION "loyalty"."reject_mutation"();

-- Hand-written: of a correction only the note changes, once, to nothing (the buyer was erased).
CREATE FUNCTION "loyalty"."guard_point_correction_update"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW."note" IS NOT NULL
     OR (to_jsonb(NEW) - 'note') IS DISTINCT FROM (to_jsonb(OLD) - 'note') THEN
    RAISE EXCEPTION 'loyalty.point_corrections: this change is not allowed'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "point_corrections_guard" BEFORE UPDATE ON "loyalty"."point_corrections"
  FOR EACH ROW EXECUTE FUNCTION "loyalty"."guard_point_correction_update"();

-- Hand-written: what an admin used of a month only rises.
CREATE FUNCTION "loyalty"."guard_correction_month_update"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW."points" < OLD."points"
     OR (to_jsonb(NEW) - 'points') IS DISTINCT FROM (to_jsonb(OLD) - 'points') THEN
    RAISE EXCEPTION 'loyalty.correction_months: this change is not allowed'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "correction_months_guard" BEFORE UPDATE ON "loyalty"."correction_months"
  FOR EACH ROW EXECUTE FUNCTION "loyalty"."guard_correction_month_update"();

-- Hand-written, at commit: a correction moved exactly its own points, in one entry (its unique key).
CREATE FUNCTION "loyalty"."check_point_correction"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  this_id uuid;
  asked integer;
  moved bigint;
BEGIN
  IF TG_TABLE_NAME = 'point_entries' THEN
    this_id := NEW."correction_id";
    IF this_id IS NULL THEN RETURN NULL; END IF;
  ELSE
    this_id := NEW."id";
  END IF;
  SELECT "points" INTO asked FROM "loyalty"."point_corrections"
   WHERE "market_id" = NEW."market_id" AND "id" = this_id;
  SELECT "available_delta" INTO moved FROM "loyalty"."point_entries"
   WHERE "market_id" = NEW."market_id" AND "source_kind" = 'CORRECTION' AND "source_id" = this_id;
  IF moved IS DISTINCT FROM asked::bigint THEN
    RAISE EXCEPTION 'loyalty.point_corrections: the correction does not match its entry'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END; $$;
CREATE CONSTRAINT TRIGGER "point_corrections_entry" AFTER INSERT ON "loyalty"."point_corrections"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "loyalty"."check_point_correction"();
CREATE CONSTRAINT TRIGGER "point_entries_correction" AFTER INSERT ON "loyalty"."point_entries"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "loyalty"."check_point_correction"();

-- Hand-written: grants. Nothing is ever deleted.
GRANT SELECT, INSERT, UPDATE ("note") ON TABLE "loyalty"."point_corrections" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("points") ON TABLE "loyalty"."correction_months" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "loyalty"."liability_alerts" TO "mondapac_app";
