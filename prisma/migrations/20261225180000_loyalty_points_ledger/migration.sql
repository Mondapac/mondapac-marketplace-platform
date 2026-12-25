-- Marketing plan PR 6.1: the points program and its ledger (section 10; ADR-0065). Additive: a new
-- schema that the running version neither reads nor writes, and no points are given while the Market
-- config `loyalty` is off or the tax answer (`promotions.gstRulingConfirmed`) is missing.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "loyalty";

-- CreateTable
CREATE TABLE "loyalty"."program_versions" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "rates" JSONB NOT NULL,
    "effective_from" TIMESTAMPTZ(6) NOT NULL,
    "published_at" TIMESTAMPTZ(6) NOT NULL,
    "published_by_account_id" UUID NOT NULL,

    CONSTRAINT "program_versions_pkey" PRIMARY KEY ("market_id","version")
);

-- CreateTable
-- Hand-written fillfactor: every entry updates the row, so the pages keep room for HOT updates.
CREATE TABLE "loyalty"."accounts" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "account_id" UUID NOT NULL,
    "pending" BIGINT NOT NULL,
    "available" BIGINT NOT NULL,
    "last_seq" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "closed_at" TIMESTAMPTZ(6),

    CONSTRAINT "accounts_pkey" PRIMARY KEY ("market_id","account_id")
) WITH (fillfactor = 70);

-- CreateTable
CREATE TABLE "loyalty"."order_decisions" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "order_id" UUID NOT NULL,
    "outcome" TEXT NOT NULL,
    "reason" TEXT,
    "decided_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "order_decisions_pkey" PRIMARY KEY ("market_id","order_id")
);

-- CreateTable
CREATE TABLE "loyalty"."order_points" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_order_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "goods_minor" BIGINT NOT NULL,
    "given" BIGINT NOT NULL,
    "reversed" BIGINT NOT NULL,
    "program_version" INTEGER NOT NULL,
    "plan_id" UUID,
    "plan_key" VARCHAR(64),
    "rate" INTEGER NOT NULL,
    "state" TEXT NOT NULL,
    "check_at" TIMESTAMPTZ(6),
    "placed_at" TIMESTAMPTZ(6) NOT NULL,
    "settled_at" TIMESTAMPTZ(6),

    CONSTRAINT "order_points_pkey" PRIMARY KEY ("market_id","seller_order_id")
);

-- CreateTable
CREATE TABLE "loyalty"."point_entries" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "account_id" UUID NOT NULL,
    "seq" BIGINT NOT NULL,
    "kind" TEXT NOT NULL,
    "pending_delta" BIGINT NOT NULL,
    "available_delta" BIGINT NOT NULL,
    "pending_after" BIGINT NOT NULL,
    "available_after" BIGINT NOT NULL,
    "source_kind" TEXT NOT NULL,
    "source_id" UUID NOT NULL,
    "source_step" BIGINT NOT NULL,
    "order_id" UUID,
    "seller_order_id" UUID,
    "program_version" INTEGER,
    "plan_id" UUID,
    "plan_key" VARCHAR(64),
    "rate" INTEGER,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "point_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "program_versions_market_id_effective_from_version_idx" ON "loyalty"."program_versions"("market_id", "effective_from", "version");

-- CreateIndex
CREATE INDEX "order_points_market_id_account_id_placed_at_idx" ON "loyalty"."order_points"("market_id", "account_id", "placed_at");

-- CreateIndex
CREATE UNIQUE INDEX "order_points_market_id_seller_order_id_account_id_key" ON "loyalty"."order_points"("market_id", "seller_order_id", "account_id");

-- CreateIndex
CREATE UNIQUE INDEX "point_entries_market_id_source_kind_source_id_kind_source_s_key" ON "loyalty"."point_entries"("market_id", "source_kind", "source_id", "kind", "source_step");

-- CreateIndex
CREATE UNIQUE INDEX "point_entries_market_id_account_id_seq_key" ON "loyalty"."point_entries"("market_id", "account_id", "seq");

-- AddForeignKey
ALTER TABLE "loyalty"."order_points" ADD CONSTRAINT "order_points_market_id_account_id_fkey" FOREIGN KEY ("market_id", "account_id") REFERENCES "loyalty"."accounts"("market_id", "account_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "loyalty"."order_points" ADD CONSTRAINT "order_points_market_id_program_version_fkey" FOREIGN KEY ("market_id", "program_version") REFERENCES "loyalty"."program_versions"("market_id", "version") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "loyalty"."point_entries" ADD CONSTRAINT "point_entries_market_id_account_id_fkey" FOREIGN KEY ("market_id", "account_id") REFERENCES "loyalty"."accounts"("market_id", "account_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "loyalty"."point_entries" ADD CONSTRAINT "point_entries_market_id_seller_order_id_account_id_fkey" FOREIGN KEY ("market_id", "seller_order_id", "account_id") REFERENCES "loyalty"."order_points"("market_id", "seller_order_id", "account_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written: the parts the job looks at again, by time.
CREATE INDEX "order_points_waiting_idx"
  ON "loyalty"."order_points" ("market_id", "check_at", "seller_order_id") WHERE "state" = 'WAITING';

-- Hand-written: scope, shape and state checks.
ALTER TABLE "loyalty"."program_versions"
  ADD CONSTRAINT "program_versions_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "program_versions_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "program_versions_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "program_versions_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "program_versions_rates_check" CHECK (
    jsonb_typeof("rates") = 'object' AND jsonb_typeof("rates" -> 'rows') IS NOT DISTINCT FROM 'array'
    AND octet_length("rates"::text) <= 65536),
  -- Never for orders of the past.
  ADD CONSTRAINT "program_versions_effective_from_check" CHECK ("effective_from" >= "published_at");

ALTER TABLE "loyalty"."accounts"
  ADD CONSTRAINT "accounts_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "accounts_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "accounts_pending_check" CHECK ("pending" >= 0),
  ADD CONSTRAINT "accounts_last_seq_check" CHECK ("last_seq" >= 0),
  -- Nothing usable is left on a closed account; a shortage may stay.
  ADD CONSTRAINT "accounts_closed_check" CHECK ("closed_at" IS NULL OR ("pending" = 0 AND "available" <= 0));

ALTER TABLE "loyalty"."order_decisions"
  ADD CONSTRAINT "order_decisions_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "order_decisions_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "order_decisions_outcome_check" CHECK (
    ("outcome" = 'EARNED' AND "reason" IS NULL) OR ("outcome" = 'NOTHING' AND "reason" IS NOT NULL)),
  ADD CONSTRAINT "order_decisions_reason_check" CHECK ("reason" ~ '^[A-Z][A-Z_]{1,31}$');

ALTER TABLE "loyalty"."order_points"
  ADD CONSTRAINT "order_points_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "order_points_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "order_points_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "order_points_goods_check" CHECK ("goods_minor" > 0),
  ADD CONSTRAINT "order_points_given_check" CHECK ("given" > 0),
  ADD CONSTRAINT "order_points_reversed_check" CHECK ("reversed" BETWEEN 0 AND "given"),
  ADD CONSTRAINT "order_points_plan_check" CHECK (("plan_id" IS NULL) = ("plan_key" IS NULL)),
  -- 0 to 10 points per major unit, two decimals.
  ADD CONSTRAINT "order_points_rate_check" CHECK ("rate" BETWEEN 0 AND 1000),
  ADD CONSTRAINT "order_points_state_check" CHECK (
    ("state" = 'WAITING' AND "check_at" IS NOT NULL AND "settled_at" IS NULL)
    OR ("state" IN ('FINAL', 'ENDED') AND "check_at" IS NULL AND "settled_at" IS NOT NULL));

ALTER TABLE "loyalty"."point_entries"
  ADD CONSTRAINT "point_entries_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "point_entries_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "point_entries_seq_check" CHECK ("seq" >= 1),
  -- What each kind moves. SPEND above zero is the return of points whose reward failed (PR 6.3).
  ADD CONSTRAINT "point_entries_kind_check" CHECK (
    ("kind" = 'PENDING' AND "pending_delta" > 0 AND "available_delta" = 0)
    OR ("kind" = 'FINAL' AND "pending_delta" < 0 AND "available_delta" = - "pending_delta")
    OR ("kind" = 'REVERSAL' AND "pending_delta" <= 0 AND "available_delta" <= 0
        AND ("pending_delta" = 0) <> ("available_delta" = 0))
    OR ("kind" = 'EXPIRY' AND "pending_delta" <= 0 AND "available_delta" <= 0
        AND "pending_delta" + "available_delta" < 0)
    OR ("kind" IN ('SPEND', 'CORRECTION') AND "pending_delta" = 0 AND "available_delta" <> 0)),
  ADD CONSTRAINT "point_entries_after_check" CHECK (
    "pending_after" >= 0
    -- Only a reversal takes the usable points below zero.
    AND ("available_after" >= 0 OR "available_delta" >= 0 OR "kind" = 'REVERSAL')),
  ADD CONSTRAINT "point_entries_source_check" CHECK (
    ("source_kind" = 'SELLER_ORDER' AND "kind" IN ('PENDING', 'FINAL', 'REVERSAL')
      AND "seller_order_id" IS NOT NULL AND "source_id" = "seller_order_id"
      AND "order_id" IS NOT NULL AND "program_version" IS NOT NULL AND "rate" IS NOT NULL
      AND ("plan_id" IS NULL) = ("plan_key" IS NULL)
      AND (("kind" = 'REVERSAL') = ("source_step" > 0)) AND "source_step" >= 0)
    OR ("source_kind" = 'ACCOUNT' AND "kind" NOT IN ('PENDING', 'FINAL', 'REVERSAL')
      AND "source_id" = "account_id" AND "source_step" = "seq"
      AND "seller_order_id" IS NULL AND "order_id" IS NULL AND "program_version" IS NULL
      AND "plan_id" IS NULL AND "plan_key" IS NULL AND "rate" IS NULL));

-- Hand-written: what is never changed or removed, whoever asks.
CREATE FUNCTION "loyalty"."reject_mutation"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'loyalty.%: % is not allowed', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END; $$;

CREATE TRIGGER "program_versions_no_change" BEFORE UPDATE OR DELETE ON "loyalty"."program_versions"
  FOR EACH ROW EXECUTE FUNCTION "loyalty"."reject_mutation"();
CREATE TRIGGER "program_versions_no_truncate" BEFORE TRUNCATE ON "loyalty"."program_versions"
  FOR EACH STATEMENT EXECUTE FUNCTION "loyalty"."reject_mutation"();
CREATE TRIGGER "order_decisions_no_change" BEFORE UPDATE OR DELETE ON "loyalty"."order_decisions"
  FOR EACH ROW EXECUTE FUNCTION "loyalty"."reject_mutation"();
CREATE TRIGGER "order_decisions_no_truncate" BEFORE TRUNCATE ON "loyalty"."order_decisions"
  FOR EACH STATEMENT EXECUTE FUNCTION "loyalty"."reject_mutation"();
CREATE TRIGGER "point_entries_no_change" BEFORE UPDATE OR DELETE ON "loyalty"."point_entries"
  FOR EACH ROW EXECUTE FUNCTION "loyalty"."reject_mutation"();
CREATE TRIGGER "point_entries_no_truncate" BEFORE TRUNCATE ON "loyalty"."point_entries"
  FOR EACH STATEMENT EXECUTE FUNCTION "loyalty"."reject_mutation"();
CREATE TRIGGER "accounts_no_delete" BEFORE DELETE ON "loyalty"."accounts"
  FOR EACH ROW EXECUTE FUNCTION "loyalty"."reject_mutation"();
CREATE TRIGGER "accounts_no_truncate" BEFORE TRUNCATE ON "loyalty"."accounts"
  FOR EACH STATEMENT EXECUTE FUNCTION "loyalty"."reject_mutation"();
CREATE TRIGGER "order_points_no_delete" BEFORE DELETE ON "loyalty"."order_points"
  FOR EACH ROW EXECUTE FUNCTION "loyalty"."reject_mutation"();
CREATE TRIGGER "order_points_no_truncate" BEFORE TRUNCATE ON "loyalty"."order_points"
  FOR EACH STATEMENT EXECUTE FUNCTION "loyalty"."reject_mutation"();

-- Hand-written: a closed account never changes (the lock's no-change update passes).
CREATE FUNCTION "loyalty"."guard_account_update"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF OLD."closed_at" IS NOT NULL AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'loyalty.accounts: a closed account never changes'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "accounts_guard" BEFORE UPDATE ON "loyalty"."accounts"
  FOR EACH ROW EXECUTE FUNCTION "loyalty"."guard_account_update"();

CREATE FUNCTION "loyalty"."guard_entry_insert"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "loyalty"."accounts"
              WHERE "market_id" = NEW."market_id" AND "account_id" = NEW."account_id"
                AND "closed_at" IS NOT NULL) THEN
    RAISE EXCEPTION 'loyalty.point_entries: the account is closed'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "point_entries_guard" BEFORE INSERT ON "loyalty"."point_entries"
  FOR EACH ROW EXECUTE FUNCTION "loyalty"."guard_entry_insert"();

-- Hand-written: a part waits, then is final or ended, once; what was taken back never returns.
CREATE FUNCTION "loyalty"."guard_order_points_update"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW."reversed" < OLD."reversed"
     OR (OLD."state" = 'ENDED' AND NEW IS DISTINCT FROM OLD)
     OR (OLD."state" = 'FINAL' AND NEW."state" <> 'FINAL') THEN
    RAISE EXCEPTION 'loyalty.order_points: this change is not allowed'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "order_points_guard" BEFORE UPDATE ON "loyalty"."order_points"
  FOR EACH ROW EXECUTE FUNCTION "loyalty"."guard_order_points_update"();

-- Hand-written, at commit: an entry goes on from the one before it, and the account says the same as
-- its last entry. Each check reads one row by a unique key, whatever the length of the ledger.
CREATE FUNCTION "loyalty"."check_entry_chain"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  before_pending bigint := 0;
  before_available bigint := 0;
BEGIN
  IF NEW."seq" > 1 THEN
    SELECT "pending_after", "available_after" INTO before_pending, before_available
      FROM "loyalty"."point_entries"
     WHERE "market_id" = NEW."market_id" AND "account_id" = NEW."account_id" AND "seq" = NEW."seq" - 1;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'loyalty.point_entries: seq has a gap' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."pending_after" <> before_pending + NEW."pending_delta"
     OR NEW."available_after" <> before_available + NEW."available_delta" THEN
    RAISE EXCEPTION 'loyalty.point_entries: the balance does not follow from the entry before'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END; $$;
CREATE CONSTRAINT TRIGGER "point_entries_chain" AFTER INSERT ON "loyalty"."point_entries"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "loyalty"."check_entry_chain"();

CREATE FUNCTION "loyalty"."check_account_balance"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  account record;
  last_entry record;
BEGIN
  SELECT "pending", "available", "last_seq" INTO account FROM "loyalty"."accounts"
   WHERE "market_id" = NEW."market_id" AND "account_id" = NEW."account_id";
  SELECT "pending_after", "available_after", "seq" INTO last_entry FROM "loyalty"."point_entries"
   WHERE "market_id" = NEW."market_id" AND "account_id" = NEW."account_id"
   ORDER BY "seq" DESC LIMIT 1;
  IF account."pending" <> COALESCE(last_entry."pending_after", 0)
     OR account."available" <> COALESCE(last_entry."available_after", 0)
     OR account."last_seq" <> COALESCE(last_entry."seq", 0) THEN
    RAISE EXCEPTION 'loyalty.accounts: the account does not match its last entry'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END; $$;
CREATE CONSTRAINT TRIGGER "accounts_balance" AFTER INSERT OR UPDATE ON "loyalty"."accounts"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "loyalty"."check_account_balance"();
CREATE CONSTRAINT TRIGGER "point_entries_balance" AFTER INSERT ON "loyalty"."point_entries"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "loyalty"."check_account_balance"();

-- Hand-written, at commit: a part of an order says the same as its own entries (a handful each).
CREATE FUNCTION "loyalty"."check_order_points"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  part record;
  total record;
  closed boolean;
BEGIN
  IF TG_TABLE_NAME = 'point_entries' AND NEW."seller_order_id" IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO part FROM "loyalty"."order_points"
   WHERE "market_id" = NEW."market_id" AND "seller_order_id" = NEW."seller_order_id";
  SELECT COALESCE(SUM("pending_delta") FILTER (WHERE "kind" = 'PENDING'), 0) AS given,
         - COALESCE(SUM("pending_delta" + "available_delta") FILTER (WHERE "kind" = 'REVERSAL'), 0) AS reversed,
         COALESCE(MAX("source_step"), 0) AS last_step,
         COUNT(*) FILTER (WHERE "kind" = 'FINAL') AS finals,
         COALESCE(SUM("pending_delta"), 0) AS still_pending
    INTO total
    FROM "loyalty"."point_entries"
   WHERE "market_id" = NEW."market_id" AND "source_kind" = 'SELLER_ORDER' AND "source_id" = NEW."seller_order_id";
  SELECT "closed_at" IS NOT NULL INTO closed FROM "loyalty"."accounts"
   WHERE "market_id" = part."market_id" AND "account_id" = part."account_id";
  IF total.given <> part."given" OR total.reversed <> part."reversed" OR total.last_step <> part."reversed"
     OR (part."state" = 'WAITING' AND (total.finals <> 0 OR total.still_pending <= 0
       OR total.still_pending <> part."given" - part."reversed" OR closed))
     OR (part."state" = 'FINAL' AND (total.finals <> 1 OR total.still_pending <> 0))
     -- Ended: all of it was taken back, or the buyer's account was closed.
     OR (part."state" = 'ENDED' AND (total.finals <> 0 OR (total.still_pending <> 0 AND NOT closed))) THEN
    RAISE EXCEPTION 'loyalty.order_points: the part does not match its entries'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END; $$;
CREATE CONSTRAINT TRIGGER "order_points_entries" AFTER INSERT OR UPDATE ON "loyalty"."order_points"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "loyalty"."check_order_points"();
CREATE CONSTRAINT TRIGGER "point_entries_order_points" AFTER INSERT ON "loyalty"."point_entries"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "loyalty"."check_order_points"();

-- Grants. Nothing is ever deleted; versions, decisions and entries are never changed.
GRANT USAGE ON SCHEMA "loyalty" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "loyalty"."program_versions" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "loyalty"."order_decisions" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "loyalty"."point_entries" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("pending", "available", "last_seq", "closed_at")
  ON TABLE "loyalty"."accounts" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("reversed", "state", "check_at", "settled_at")
  ON TABLE "loyalty"."order_points" TO "mondapac_app";
