-- Marketing plan PR 6.3: buyers turn points into rewards. A redemption takes its points once, when it
-- is written, and gives them back at most once, when no reward could be made. Nothing is redeemed while
-- `loyalty.enabled` or the tax answer is off, and no SPEND entry exists yet, so the stricter check on
-- the source of an entry meets no row.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- Hand-written: the order of every writer (the account, then its entries), so none of them waits for this
-- migration while it waits for them.
LOCK TABLE "loyalty"."accounts" IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE "loyalty"."point_entries" IN ACCESS EXCLUSIVE MODE;

-- AlterTable
ALTER TABLE "loyalty"."point_entries" ADD COLUMN     "redemption_id" UUID;

-- CreateTable
CREATE TABLE "loyalty"."redemptions" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "account_id" UUID NOT NULL,
    "request_key" UUID NOT NULL,
    "program_version" INTEGER NOT NULL,
    "reward_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "points" INTEGER NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "benefit" JSONB NOT NULL,
    "state" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL,
    "sent_at" TIMESTAMPTZ(6),
    "check_at" TIMESTAMPTZ(6),
    "made_id" UUID,
    "refusal" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "settled_at" TIMESTAMPTZ(6),

    CONSTRAINT "redemptions_pkey" PRIMARY KEY ("market_id","id")
);

-- CreateTable
CREATE TABLE "loyalty"."redemption_switches" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "on" BOOLEAN NOT NULL,
    "set_at" TIMESTAMPTZ(6) NOT NULL,
    "set_by_account_id" UUID NOT NULL,

    CONSTRAINT "redemption_switches_pkey" PRIMARY KEY ("market_id","version")
);

-- CreateTable
CREATE TABLE "loyalty"."outbox" (
    "event_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "aggregate_type" TEXT NOT NULL,
    "aggregate_id" UUID NOT NULL,
    "aggregate_version" INTEGER NOT NULL,
    "correlation_id" TEXT NOT NULL,
    "causation_id" UUID,
    "payload" JSONB NOT NULL,
    "published_at" TIMESTAMPTZ(6),

    CONSTRAINT "outbox_pkey" PRIMARY KEY ("event_id")
);

-- CreateIndex
CREATE INDEX "redemptions_market_id_account_id_created_at_idx" ON "loyalty"."redemptions"("market_id", "account_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "redemptions_market_id_id_account_id_key" ON "loyalty"."redemptions"("market_id", "id", "account_id");

-- CreateIndex
CREATE UNIQUE INDEX "redemptions_market_id_account_id_request_key_key" ON "loyalty"."redemptions"("market_id", "account_id", "request_key");

-- CreateIndex
CREATE UNIQUE INDEX "outbox_market_id_aggregate_id_aggregate_version_key" ON "loyalty"."outbox"("market_id", "aggregate_id", "aggregate_version");

-- AddForeignKey
ALTER TABLE "loyalty"."point_entries" ADD CONSTRAINT "point_entries_market_id_redemption_id_account_id_fkey" FOREIGN KEY ("market_id", "redemption_id", "account_id") REFERENCES "loyalty"."redemptions"("market_id", "id", "account_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "loyalty"."redemptions" ADD CONSTRAINT "redemptions_market_id_account_id_fkey" FOREIGN KEY ("market_id", "account_id") REFERENCES "loyalty"."accounts"("market_id", "account_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "loyalty"."redemptions" ADD CONSTRAINT "redemptions_market_id_program_version_fkey" FOREIGN KEY ("market_id", "program_version") REFERENCES "loyalty"."program_versions"("market_id", "version") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- Hand-written: the redemptions the job tries (again), by time.
CREATE INDEX "redemptions_held_idx"
  ON "loyalty"."redemptions" ("market_id", "check_at", "id") WHERE "state" = 'HELD';

-- Hand-written: one reward is made for one redemption.
CREATE UNIQUE INDEX "redemptions_made_key"
  ON "loyalty"."redemptions" ("market_id", "kind", "made_id") WHERE "made_id" IS NOT NULL;

-- Hand-written: scope, shape and state checks.
ALTER TABLE "loyalty"."redemptions"
  ADD CONSTRAINT "redemptions_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "redemptions_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "redemptions_kind_check" CHECK (
    "kind" IN ('COUPON', 'FREE_DELIVERY', 'STORE_CREDIT', 'PLAN')),
  ADD CONSTRAINT "redemptions_points_check" CHECK ("points" BETWEEN 1 AND 1000000),
  ADD CONSTRAINT "redemptions_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "redemptions_benefit_check" CHECK (
    jsonb_typeof("benefit") = 'object' AND ("benefit" ->> 'kind') IS NOT DISTINCT FROM "kind"
    AND octet_length("benefit"::text) <= 2048),
  ADD CONSTRAINT "redemptions_attempts_check" CHECK ("attempts" >= 0),
  ADD CONSTRAINT "redemptions_refusal_check" CHECK ("refusal" ~ '^[A-Z][A-Z_]{1,31}$'),
  ADD CONSTRAINT "redemptions_state_check" CHECK (
    ("state" = 'HELD' AND "check_at" IS NOT NULL AND "settled_at" IS NULL
      AND "made_id" IS NULL AND "refusal" IS NULL)
    OR ("state" IN ('DONE', 'RETURNED', 'ENDED') AND "check_at" IS NULL AND "settled_at" IS NOT NULL
      AND ("state" = 'DONE') = ("made_id" IS NOT NULL)
      AND ("state" = 'RETURNED') = ("refusal" IS NOT NULL)
      AND ("state" <> 'DONE' OR "sent_at" IS NOT NULL)));

ALTER TABLE "loyalty"."redemption_switches"
  ADD CONSTRAINT "redemption_switches_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "redemption_switches_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "redemption_switches_version_check" CHECK ("version" >= 1);

ALTER TABLE "loyalty"."outbox"
  ADD CONSTRAINT "outbox_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "outbox_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "outbox_type_check" CHECK ("type" ~ '^loyalty\.[a-z0-9-]+\.v[1-9][0-9]*$'),
  ADD CONSTRAINT "outbox_aggregate_type_check" CHECK ("aggregate_type" ~ '^[a-z][a-z0-9-]*$'),
  ADD CONSTRAINT "outbox_aggregate_version_check" CHECK ("aggregate_version" >= 1),
  ADD CONSTRAINT "outbox_correlation_id_check" CHECK ("correlation_id" ~ '^[A-Za-z0-9._-]{8,128}$'),
  ADD CONSTRAINT "outbox_payload_check" CHECK (jsonb_typeof("payload") = 'object');

-- Hand-written: the relay reads the unpublished rows of a Market in event order.
CREATE INDEX "outbox_market_id_event_id_unpublished_idx"
  ON "loyalty"."outbox" ("market_id", "event_id") WHERE "published_at" IS NULL;

-- Hand-written: SPEND names its redemption. With the unique key of the entries, one redemption takes
-- points once (step 0) and gives them back once (step 1).
ALTER TABLE "loyalty"."point_entries"
  DROP CONSTRAINT "point_entries_source_check",
  ADD CONSTRAINT "point_entries_source_check" CHECK (
    ("source_kind" = 'SELLER_ORDER' AND "kind" IN ('PENDING', 'FINAL', 'REVERSAL')
      AND "seller_order_id" IS NOT NULL AND "source_id" = "seller_order_id"
      AND "order_id" IS NOT NULL AND "program_version" IS NOT NULL AND "rate" IS NOT NULL
      AND ("plan_id" IS NULL) = ("plan_key" IS NULL)
      AND (("kind" = 'REVERSAL') = ("source_step" > 0)) AND "source_step" >= 0
      AND "redemption_id" IS NULL)
    OR ("seller_order_id" IS NULL AND "order_id" IS NULL AND "program_version" IS NULL
      AND "plan_id" IS NULL AND "plan_key" IS NULL AND "rate" IS NULL
      AND (("source_kind" = 'REDEMPTION' AND "kind" = 'SPEND'
          AND "redemption_id" IS NOT NULL AND "source_id" = "redemption_id"
          AND (("source_step" = 0 AND "available_delta" < 0)
            OR ("source_step" = 1 AND "available_delta" > 0)))
        OR ("source_kind" = 'ACCOUNT' AND "kind" IN ('EXPIRY', 'CORRECTION')
          AND "source_id" = "account_id" AND "source_step" = "seq"
          AND "redemption_id" IS NULL))));

-- Hand-written: what is never changed or removed, whoever asks.
CREATE TRIGGER "redemptions_no_delete" BEFORE DELETE ON "loyalty"."redemptions"
  FOR EACH ROW EXECUTE FUNCTION "loyalty"."reject_mutation"();
CREATE TRIGGER "redemptions_no_truncate" BEFORE TRUNCATE ON "loyalty"."redemptions"
  FOR EACH STATEMENT EXECUTE FUNCTION "loyalty"."reject_mutation"();
CREATE TRIGGER "redemption_switches_no_change" BEFORE UPDATE OR DELETE ON "loyalty"."redemption_switches"
  FOR EACH ROW EXECUTE FUNCTION "loyalty"."reject_mutation"();
CREATE TRIGGER "redemption_switches_no_truncate" BEFORE TRUNCATE ON "loyalty"."redemption_switches"
  FOR EACH STATEMENT EXECUTE FUNCTION "loyalty"."reject_mutation"();

-- Hand-written: a redemption is held, then settled once; what was promised never changes.
CREATE FUNCTION "loyalty"."guard_redemption_update"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF OLD."state" <> 'HELD' OR NEW."attempts" < OLD."attempts"
     OR (OLD."sent_at" IS NOT NULL AND NEW."sent_at" IS DISTINCT FROM OLD."sent_at")
     OR (NEW."market_id", NEW."tenant_id", NEW."id", NEW."account_id", NEW."request_key",
         NEW."program_version", NEW."reward_id", NEW."kind", NEW."points", NEW."currency",
         NEW."benefit", NEW."created_at")
       IS DISTINCT FROM
        (OLD."market_id", OLD."tenant_id", OLD."id", OLD."account_id", OLD."request_key",
         OLD."program_version", OLD."reward_id", OLD."kind", OLD."points", OLD."currency",
         OLD."benefit", OLD."created_at") THEN
    RAISE EXCEPTION 'loyalty.redemptions: this change is not allowed'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "redemptions_guard" BEFORE UPDATE ON "loyalty"."redemptions"
  FOR EACH ROW EXECUTE FUNCTION "loyalty"."guard_redemption_update"();

-- Hand-written, at commit: a redemption took its points, and has them back exactly when it is RETURNED.
-- Two rows at most, by the unique key of the entries. It ENDED without either only for an erased buyer.
CREATE FUNCTION "loyalty"."check_redemption"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  this_id uuid;
  redemption record;
  total record;
BEGIN
  IF TG_TABLE_NAME = 'point_entries' THEN
    this_id := NEW."redemption_id";
    IF this_id IS NULL THEN RETURN NULL; END IF;
  ELSE
    this_id := NEW."id";
  END IF;
  SELECT "points", "state", "account_id" INTO redemption FROM "loyalty"."redemptions"
   WHERE "market_id" = NEW."market_id" AND "id" = this_id;
  SELECT COALESCE(SUM("available_delta") FILTER (WHERE "source_step" = 0), 0) AS taken,
         COALESCE(SUM("available_delta") FILTER (WHERE "source_step" = 1), 0) AS given_back
    INTO total
    FROM "loyalty"."point_entries"
   WHERE "market_id" = NEW."market_id" AND "source_kind" = 'REDEMPTION' AND "source_id" = this_id;
  IF total.taken <> - redemption."points"
     OR total.given_back <> (CASE WHEN redemption."state" = 'RETURNED' THEN redemption."points" ELSE 0 END) THEN
    RAISE EXCEPTION 'loyalty.redemptions: the redemption does not match its entries'
      USING ERRCODE = 'check_violation';
  END IF;
  IF redemption."state" = 'ENDED' AND NOT EXISTS (
    SELECT 1 FROM "loyalty"."accounts"
     WHERE "market_id" = NEW."market_id" AND "account_id" = redemption."account_id"
       AND "closed_at" IS NOT NULL) THEN
    RAISE EXCEPTION 'loyalty.redemptions: only an erased buyer loses the points and the reward'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END; $$;
CREATE CONSTRAINT TRIGGER "redemptions_entries" AFTER INSERT OR UPDATE ON "loyalty"."redemptions"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "loyalty"."check_redemption"();
CREATE CONSTRAINT TRIGGER "point_entries_redemption" AFTER INSERT ON "loyalty"."point_entries"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "loyalty"."check_redemption"();

-- Hand-written: grants. Nothing is ever deleted; what was promised never changes.
GRANT SELECT, INSERT,
  UPDATE ("state", "attempts", "sent_at", "check_at", "made_id", "refusal", "settled_at")
  ON TABLE "loyalty"."redemptions" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "loyalty"."redemption_switches" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("published_at") ON TABLE "loyalty"."outbox" TO "mondapac_app";
