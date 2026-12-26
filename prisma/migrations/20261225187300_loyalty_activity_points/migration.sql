-- Marketing plan PR 6.5: points for activities and for the missions of a month, beside those of a
-- purchase. Additive: no version of the program is published and `loyalty.enabled` is off, so every table
-- it touches is empty or nearly so, and the running version neither reads nor writes what is new.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- Hand-written: all at once, so the tables change together. A settling part reads `order_points` before
-- it locks its account, the other way round than here; no part exists while no version is published, so
-- nothing settles now. A later migration that locks these tables with parts in them cannot copy this.
LOCK TABLE "loyalty"."accounts" IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE "loyalty"."program_versions" IN ACCESS EXCLUSIVE MODE;
LOCK TABLE "loyalty"."order_points" IN ACCESS EXCLUSIVE MODE;
LOCK TABLE "loyalty"."point_entries" IN ACCESS EXCLUSIVE MODE;

-- AlterTable
ALTER TABLE "loyalty"."program_versions" ADD COLUMN     "activities" JSONB;

-- AlterTable
ALTER TABLE "loyalty"."order_points" ADD COLUMN     "month" DATE,
ADD COLUMN     "seller_id" UUID;

-- AlterTable
ALTER TABLE "loyalty"."point_entries" ADD COLUMN     "award_id" UUID;

-- CreateTable
CREATE TABLE "loyalty"."activity_awards" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "account_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "subject" VARCHAR(64) NOT NULL,
    "month" DATE NOT NULL,
    "points" INTEGER NOT NULL,
    "program_version" INTEGER NOT NULL,
    "order_id" UUID NOT NULL,
    "seller_order_id" UUID,
    "shops" INTEGER,
    "state" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "settled_at" TIMESTAMPTZ(6),

    CONSTRAINT "activity_awards_pkey" PRIMARY KEY ("market_id","id")
);

-- CreateTable
CREATE TABLE "loyalty"."activity_months" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "month" DATE NOT NULL,
    "given" BIGINT NOT NULL,

    CONSTRAINT "activity_months_pkey" PRIMARY KEY ("market_id","month")
);

-- CreateIndex
CREATE INDEX "activity_awards_market_id_account_id_month_idx" ON "loyalty"."activity_awards"("market_id", "account_id", "month");

-- CreateIndex
CREATE UNIQUE INDEX "activity_awards_market_id_id_account_id_key" ON "loyalty"."activity_awards"("market_id", "id", "account_id");

-- AddForeignKey
ALTER TABLE "loyalty"."point_entries" ADD CONSTRAINT "point_entries_market_id_award_id_account_id_fkey" FOREIGN KEY ("market_id", "award_id", "account_id") REFERENCES "loyalty"."activity_awards"("market_id", "id", "account_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "loyalty"."activity_awards" ADD CONSTRAINT "activity_awards_market_id_account_id_fkey" FOREIGN KEY ("market_id", "account_id") REFERENCES "loyalty"."accounts"("market_id", "account_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "loyalty"."activity_awards" ADD CONSTRAINT "activity_awards_market_id_program_version_fkey" FOREIGN KEY ("market_id", "program_version") REFERENCES "loyalty"."program_versions"("market_id", "version") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written: an activity gives its points once for what it was for, unless they were taken back.
CREATE UNIQUE INDEX "activity_awards_live_key"
  ON "loyalty"."activity_awards" ("market_id", "account_id", "kind", "subject") WHERE "state" <> 'ENDED';

-- Hand-written: scope, shape and state checks.
ALTER TABLE "loyalty"."program_versions"
  ADD CONSTRAINT "program_versions_activities_check" CHECK (
    "activities" IS NULL OR (jsonb_typeof("activities") = 'object'
      AND jsonb_typeof("activities" -> 'ways') IS NOT DISTINCT FROM 'array'
      AND octet_length("activities"::text) <= 8192));

ALTER TABLE "loyalty"."order_points"
  ADD CONSTRAINT "order_points_shop_check" CHECK (
    ("seller_id" IS NULL) = ("month" IS NULL)
    AND ("month" IS NULL OR EXTRACT(DAY FROM "month") = 1));

ALTER TABLE "loyalty"."activity_awards"
  ADD CONSTRAINT "activity_awards_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "activity_awards_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "activity_awards_month_check" CHECK (EXTRACT(DAY FROM "month") = 1),
  ADD CONSTRAINT "activity_awards_points_check" CHECK ("points" BETWEEN 1 AND 10000),
  -- What each kind is given for, and what it rests on.
  ADD CONSTRAINT "activity_awards_kind_check" CHECK (
    ("kind" IN ('FIRST_ORDER', 'ACCOUNT_COMPLETE') AND "subject" = 'once'
      AND "seller_order_id" IS NULL AND "shops" IS NULL)
    OR ("kind" = 'SHOPS_IN_MONTH' AND "subject" = to_char("month", 'YYYY-MM-DD')
      AND "seller_order_id" IS NULL AND "shops" IS NOT NULL AND "shops" >= 2)
    OR ("kind" IN ('NEW_SHOP', 'NEW_CATEGORY') AND "subject" ~ '^[0-9a-f-]{36}$'
      AND "seller_order_id" IS NOT NULL AND "shops" IS NULL)),
  ADD CONSTRAINT "activity_awards_state_check" CHECK (
    ("state" = 'WAITING' AND "settled_at" IS NULL)
    OR ("state" IN ('FINAL', 'ENDED') AND "settled_at" IS NOT NULL));

ALTER TABLE "loyalty"."activity_months"
  ADD CONSTRAINT "activity_months_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "activity_months_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "activity_months_month_check" CHECK (EXTRACT(DAY FROM "month") = 1),
  ADD CONSTRAINT "activity_months_given_check" CHECK ("given" >= 0);

-- Hand-written: PENDING, FINAL and REVERSAL come from a purchase or from an award. With the unique key of
-- the entries, an award is given once, becomes final once and is taken back once, whole.
ALTER TABLE "loyalty"."point_entries"
  DROP CONSTRAINT "point_entries_source_check",
  ADD CONSTRAINT "point_entries_source_check" CHECK (
    ("source_kind" = 'SELLER_ORDER' AND "kind" IN ('PENDING', 'FINAL', 'REVERSAL')
      AND "seller_order_id" IS NOT NULL AND "source_id" = "seller_order_id"
      AND "order_id" IS NOT NULL AND "program_version" IS NOT NULL AND "rate" IS NOT NULL
      AND ("plan_id" IS NULL) = ("plan_key" IS NULL)
      AND (("kind" = 'REVERSAL') = ("source_step" > 0)) AND "source_step" >= 0
      AND "redemption_id" IS NULL AND "award_id" IS NULL)
    OR ("seller_order_id" IS NULL AND "order_id" IS NULL AND "program_version" IS NULL
      AND "plan_id" IS NULL AND "plan_key" IS NULL AND "rate" IS NULL
      AND (("source_kind" = 'REDEMPTION' AND "kind" = 'SPEND'
          AND "redemption_id" IS NOT NULL AND "source_id" = "redemption_id" AND "award_id" IS NULL
          AND (("source_step" = 0 AND "available_delta" < 0)
            OR ("source_step" = 1 AND "available_delta" > 0)))
        OR ("source_kind" = 'ACTIVITY' AND "kind" IN ('PENDING', 'FINAL', 'REVERSAL')
          AND "award_id" IS NOT NULL AND "source_id" = "award_id" AND "redemption_id" IS NULL
          AND "source_step" = (CASE WHEN "kind" = 'REVERSAL'
            THEN - ("pending_delta" + "available_delta") ELSE 0 END))
        OR ("source_kind" = 'ACCOUNT' AND "kind" IN ('EXPIRY', 'CORRECTION')
          AND "source_id" = "account_id" AND "source_step" = "seq"
          AND "redemption_id" IS NULL AND "award_id" IS NULL))));

-- Hand-written: what is never changed or removed, whoever asks.
CREATE TRIGGER "activity_awards_no_delete" BEFORE DELETE ON "loyalty"."activity_awards"
  FOR EACH ROW EXECUTE FUNCTION "loyalty"."reject_mutation"();
CREATE TRIGGER "activity_awards_no_truncate" BEFORE TRUNCATE ON "loyalty"."activity_awards"
  FOR EACH STATEMENT EXECUTE FUNCTION "loyalty"."reject_mutation"();
CREATE TRIGGER "activity_months_no_delete" BEFORE DELETE ON "loyalty"."activity_months"
  FOR EACH ROW EXECUTE FUNCTION "loyalty"."reject_mutation"();
CREATE TRIGGER "activity_months_no_truncate" BEFORE TRUNCATE ON "loyalty"."activity_months"
  FOR EACH STATEMENT EXECUTE FUNCTION "loyalty"."reject_mutation"();

-- Hand-written: an award waits, then is final or ended; a final one can still end. What it was given for
-- never changes.
CREATE FUNCTION "loyalty"."guard_activity_award_update"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF OLD."state" = 'ENDED' OR NEW."state" = 'WAITING'
     OR (NEW."market_id", NEW."tenant_id", NEW."id", NEW."account_id", NEW."kind", NEW."subject",
         NEW."month", NEW."points", NEW."program_version", NEW."order_id", NEW."seller_order_id",
         NEW."shops", NEW."created_at")
       IS DISTINCT FROM
        (OLD."market_id", OLD."tenant_id", OLD."id", OLD."account_id", OLD."kind", OLD."subject",
         OLD."month", OLD."points", OLD."program_version", OLD."order_id", OLD."seller_order_id",
         OLD."shops", OLD."created_at") THEN
    RAISE EXCEPTION 'loyalty.activity_awards: this change is not allowed'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "activity_awards_guard" BEFORE UPDATE ON "loyalty"."activity_awards"
  FOR EACH ROW EXECUTE FUNCTION "loyalty"."guard_activity_award_update"();

-- Hand-written, at commit: an award says the same as its own entries, three at most by their unique key.
CREATE FUNCTION "loyalty"."check_activity_award"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  this_id uuid;
  award record;
  total record;
BEGIN
  IF TG_TABLE_NAME = 'point_entries' THEN
    this_id := NEW."award_id";
    IF this_id IS NULL THEN RETURN NULL; END IF;
  ELSE
    this_id := NEW."id";
  END IF;
  SELECT "points", "state", "account_id" INTO award FROM "loyalty"."activity_awards"
   WHERE "market_id" = NEW."market_id" AND "id" = this_id;
  SELECT COALESCE(SUM("pending_delta") FILTER (WHERE "kind" = 'PENDING'), 0) AS given,
         COUNT(*) FILTER (WHERE "kind" = 'FINAL') AS finals,
         COUNT(*) FILTER (WHERE "kind" = 'REVERSAL') AS reversals,
         COALESCE(SUM("pending_delta"), 0) AS still_pending,
         COALESCE(SUM("available_delta"), 0) AS still_available
    INTO total
    FROM "loyalty"."point_entries"
   WHERE "market_id" = NEW."market_id" AND "source_kind" = 'ACTIVITY' AND "source_id" = this_id;
  IF total.given <> award."points"
     OR (award."state" = 'WAITING' AND (total.finals <> 0 OR total.reversals <> 0))
     OR (award."state" = 'FINAL' AND (total.finals <> 1 OR total.reversals <> 0
       OR total.still_pending <> 0 OR total.still_available <> award."points"))
     -- Taken back whole, from where the points were; or the buyer was erased while they waited.
     OR (award."state" = 'ENDED' AND NOT (
       (total.reversals = 1 AND total.still_pending = 0 AND total.still_available = 0)
       OR (total.reversals = 0 AND total.finals = 0 AND EXISTS (
         SELECT 1 FROM "loyalty"."accounts"
          WHERE "market_id" = NEW."market_id" AND "account_id" = award."account_id"
            AND "closed_at" IS NOT NULL)))) THEN
    RAISE EXCEPTION 'loyalty.activity_awards: the award does not match its entries'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END; $$;
CREATE CONSTRAINT TRIGGER "activity_awards_entries" AFTER INSERT OR UPDATE ON "loyalty"."activity_awards"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "loyalty"."check_activity_award"();
CREATE CONSTRAINT TRIGGER "point_entries_activity_award" AFTER INSERT ON "loyalty"."point_entries"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "loyalty"."check_activity_award"();

-- Hand-written: grants. Nothing is ever deleted; what an award was given for never changes.
GRANT SELECT, INSERT, UPDATE ("state", "settled_at")
  ON TABLE "loyalty"."activity_awards" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("given") ON TABLE "loyalty"."activity_months" TO "mondapac_app";
