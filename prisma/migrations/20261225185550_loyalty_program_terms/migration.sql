-- Marketing plan PR 6.2: a version of the points program also holds the rewards and how long points
-- stay, one that takes something away starts 60 days after it is published (R20), a version can be
-- taken back before it starts, and the points have a name. No version was ever published, so
-- `program_versions` is empty and the new columns need no default.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- AlterTable
ALTER TABLE "loyalty"."program_versions" ADD COLUMN     "expiry_months" INTEGER NOT NULL,
ADD COLUMN     "rewards" JSONB NOT NULL,
ADD COLUMN     "worse" BOOLEAN NOT NULL;

-- CreateTable
CREATE TABLE "loyalty"."program_cancellations" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "cancelled_at" TIMESTAMPTZ(6) NOT NULL,
    "cancelled_by_account_id" UUID NOT NULL,

    CONSTRAINT "program_cancellations_pkey" PRIMARY KEY ("market_id","version")
);

-- CreateTable
CREATE TABLE "loyalty"."program_names" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "name" VARCHAR(30) NOT NULL,
    "set_at" TIMESTAMPTZ(6) NOT NULL,
    "set_by_account_id" UUID NOT NULL,

    CONSTRAINT "program_names_pkey" PRIMARY KEY ("market_id","version")
);

-- AddForeignKey
ALTER TABLE "loyalty"."program_cancellations" ADD CONSTRAINT "program_cancellations_market_id_version_fkey" FOREIGN KEY ("market_id", "version") REFERENCES "loyalty"."program_versions"("market_id", "version") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written: shape, scope and the notice time.
ALTER TABLE "loyalty"."program_versions"
  ADD CONSTRAINT "program_versions_rewards_check" CHECK (
    jsonb_typeof("rewards") = 'array' AND octet_length("rewards"::text) <= 65536),
  ADD CONSTRAINT "program_versions_expiry_months_check" CHECK ("expiry_months" BETWEEN 1 AND 60),
  -- In hours: days would follow the time zone of the session.
  ADD CONSTRAINT "program_versions_notice_check" CHECK (
    NOT "worse" OR "effective_from" >= "published_at" + INTERVAL '1440 hours');

ALTER TABLE "loyalty"."program_cancellations"
  ADD CONSTRAINT "program_cancellations_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "program_cancellations_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$');

ALTER TABLE "loyalty"."program_names"
  ADD CONSTRAINT "program_names_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "program_names_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "program_names_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "program_names_name_check" CHECK (
    "name" = btrim("name") AND "name" <> '' AND "name" !~ '[[:cntrl:]]');

-- Hand-written: never changed or removed, whoever asks.
CREATE TRIGGER "program_cancellations_no_change" BEFORE UPDATE OR DELETE ON "loyalty"."program_cancellations"
  FOR EACH ROW EXECUTE FUNCTION "loyalty"."reject_mutation"();
CREATE TRIGGER "program_cancellations_no_truncate" BEFORE TRUNCATE ON "loyalty"."program_cancellations"
  FOR EACH STATEMENT EXECUTE FUNCTION "loyalty"."reject_mutation"();
CREATE TRIGGER "program_names_no_change" BEFORE UPDATE OR DELETE ON "loyalty"."program_names"
  FOR EACH ROW EXECUTE FUNCTION "loyalty"."reject_mutation"();
CREATE TRIGGER "program_names_no_truncate" BEFORE TRUNCATE ON "loyalty"."program_names"
  FOR EACH STATEMENT EXECUTE FUNCTION "loyalty"."reject_mutation"();

-- Hand-written: a version that began is never taken back; orders were placed under it. By the clock of
-- the database too, so that neither a slow request nor a back-dated row takes one back.
CREATE FUNCTION "loyalty"."guard_program_cancellation"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "loyalty"."program_versions"
                  WHERE "market_id" = NEW."market_id" AND "version" = NEW."version"
                    AND "effective_from" > GREATEST(NEW."cancelled_at", clock_timestamp())) THEN
    RAISE EXCEPTION 'loyalty.program_cancellations: the version is not waiting to start'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "program_cancellations_guard" BEFORE INSERT ON "loyalty"."program_cancellations"
  FOR EACH ROW EXECUTE FUNCTION "loyalty"."guard_program_cancellation"();

-- Hand-written: the application role reads and adds, nothing else.
GRANT SELECT, INSERT ON TABLE "loyalty"."program_cancellations" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "loyalty"."program_names" TO "mondapac_app";
