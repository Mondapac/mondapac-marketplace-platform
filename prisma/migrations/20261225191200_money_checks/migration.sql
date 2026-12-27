-- The nightly comparison of our books with Stripe (accounting 1.3; docs/design/data/
-- commission-payouts.md 3.3b, docs/design/domain/commission-payouts.md 4.9a). One row for each time a
-- check looked at one Market-local day, also when it could not, and one row for each difference it
-- found. Nothing here changes a book: an admin finds the cause.
--
-- New tables only: no lock on an existing one, nothing to backfill.
SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "commission_payouts"."money_check_runs" (
    "market_id" VARCHAR(8) NOT NULL,
    "id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "check_name" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "day_from" TIMESTAMPTZ(6) NOT NULL,
    "day_to" TIMESTAMPTZ(6) NOT NULL,
    "state" TEXT NOT NULL,
    "reason_code" TEXT,
    "compared" INTEGER,
    "found" INTEGER,
    "truncated" BOOLEAN NOT NULL,
    "started_at" TIMESTAMPTZ(6) NOT NULL,
    "finished_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "money_check_runs_pkey" PRIMARY KEY ("market_id","id")
);

-- CreateTable
CREATE TABLE "commission_payouts"."money_check_differences" (
    "market_id" VARCHAR(8) NOT NULL,
    "id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "check_name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "subject_type" TEXT NOT NULL,
    "subject_ref" TEXT NOT NULL,
    "provider_ref" TEXT,
    "seller_id" UUID,
    "order_id" UUID,
    "ours_minor" BIGINT,
    "ours_currency" CHAR(3),
    "ours_state" TEXT,
    "stripe_minor" BIGINT,
    "stripe_currency" CHAR(3),
    "stripe_state" TEXT,
    "first_day" DATE NOT NULL,
    "last_day" DATE NOT NULL,
    "found_at" TIMESTAMPTZ(6) NOT NULL,
    "last_found_at" TIMESTAMPTZ(6) NOT NULL,
    "gone_at" TIMESTAMPTZ(6),
    "closed_at" TIMESTAMPTZ(6),
    "closed_by" UUID,
    "close_reason" TEXT,

    CONSTRAINT "money_check_differences_pkey" PRIMARY KEY ("market_id","id")
);

-- CreateIndex
CREATE INDEX "money_check_runs_market_id_check_name_day_finished_at_idx" ON "commission_payouts"."money_check_runs"("market_id", "check_name", "day", "finished_at" DESC);

-- ---------------------------------------------------------------------------------------------
-- Hand-written: checks
-- ---------------------------------------------------------------------------------------------

ALTER TABLE "commission_payouts"."money_check_runs"
  ADD CONSTRAINT "money_check_runs_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "money_check_runs_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "money_check_runs_check_name_check" CHECK ("check_name" IN
    ('seller-transfers', 'buyer-payments', 'refunds', 'stripe-fees')),
  ADD CONSTRAINT "money_check_runs_window_check" CHECK (
    "day_from" < "day_to" AND "started_at" <= "finished_at"),
  ADD CONSTRAINT "money_check_runs_reason_code_check" CHECK ("reason_code" IN
    ('no-key', 'live-mode', 'provider-unavailable', 'books-unavailable', 'too-many', 'out-of-time')),
  -- A check that did not run has a reason and no numbers, so it can never read as "agrees".
  ADD CONSTRAINT "money_check_runs_state_check" CHECK (
    CASE "state"
      WHEN 'match' THEN "reason_code" IS NULL AND "compared" IS NOT NULL AND "compared" >= 0
        AND "found" IS NOT NULL AND "found" = 0 AND NOT "truncated"
      WHEN 'differences' THEN "reason_code" IS NULL AND "compared" IS NOT NULL AND "compared" >= 0
        AND "found" IS NOT NULL AND "found" > 0
      WHEN 'not-run' THEN "reason_code" IS NOT NULL AND "compared" IS NULL AND "found" IS NULL
        AND NOT "truncated"
      ELSE false
    END);

ALTER TABLE "commission_payouts"."money_check_differences"
  ADD CONSTRAINT "money_check_differences_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "money_check_differences_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "money_check_differences_check_name_check" CHECK ("check_name" IN
    ('seller-transfers', 'buyer-payments', 'refunds', 'stripe-fees')),
  ADD CONSTRAINT "money_check_differences_kind_check" CHECK ("kind" IN
    ('only-at-stripe', 'only-here', 'amount', 'currency', 'state', 'account', 'reversed', 'market',
     'reference', 'unreadable', 'payout-state', 'payout-amount', 'payout-reversed')),
  ADD CONSTRAINT "money_check_differences_subject_type_check" CHECK ("subject_type" IN
    ('order', 'refund', 'payout', 'fee', 'stripe-object')),
  -- Ids only: neither a name, an address nor a free text of Stripe's fits.
  ADD CONSTRAINT "money_check_differences_refs_check" CHECK (
    "subject_ref" ~ '^[A-Za-z0-9:_-]{1,204}$'
    AND ("provider_ref" IS NULL OR "provider_ref" ~ '^(ch|py|pi|re|pyr|tr|txn)_[A-Za-z0-9_]{1,200}$')),
  ADD CONSTRAINT "money_check_differences_states_check" CHECK (
    ("ours_state" IS NULL OR "ours_state" ~ '^[a-z][a-z-]{1,31}$')
    AND ("stripe_state" IS NULL OR "stripe_state" ~ '^[a-z][a-z-]{1,31}$')),
  ADD CONSTRAINT "money_check_differences_sides_check" CHECK (
    ("ours_minor" IS NULL) = ("ours_currency" IS NULL)
    AND ("stripe_minor" IS NULL) = ("stripe_currency" IS NULL)
    AND ("ours_state" IS NULL OR "ours_minor" IS NOT NULL)
    AND ("stripe_state" IS NULL OR "stripe_minor" IS NOT NULL)
    AND ("ours_minor" IS NULL OR "ours_minor" >= 0)
    AND ("stripe_minor" IS NULL OR "stripe_minor" >= 0)
    AND ("ours_currency" IS NULL OR "ours_currency" ~ '^[A-Z]{3}$')
    AND ("stripe_currency" IS NULL OR "stripe_currency" ~ '^[A-Z]{3}$')),
  -- What each kind says, and that the two sides really differ in it.
  ADD CONSTRAINT "money_check_differences_kind_sides_check" CHECK (
    CASE "kind"
      WHEN 'only-at-stripe' THEN "ours_minor" IS NULL AND "stripe_minor" IS NOT NULL
        AND "provider_ref" IS NOT NULL
      WHEN 'only-here' THEN "ours_minor" IS NOT NULL AND "stripe_minor" IS NULL
      WHEN 'unreadable' THEN "ours_minor" IS NULL AND "stripe_minor" IS NULL
        AND "provider_ref" IS NOT NULL
      WHEN 'currency' THEN "ours_minor" IS NOT NULL AND "stripe_minor" IS NOT NULL
        AND "ours_currency" <> "stripe_currency"
      WHEN 'state' THEN "ours_state" IS NOT NULL AND "stripe_state" IS NOT NULL
        AND "ours_state" <> "stripe_state"
      WHEN 'payout-state' THEN "ours_state" IS NOT NULL AND "stripe_state" IS NOT NULL
      WHEN 'payout-amount' THEN "ours_minor" IS NOT NULL AND "stripe_minor" IS NOT NULL
        AND ("ours_minor" <> "stripe_minor" OR "ours_currency" <> "stripe_currency")
      WHEN 'amount' THEN "ours_minor" IS NOT NULL AND "stripe_minor" IS NOT NULL
        AND "ours_minor" <> "stripe_minor"
      WHEN 'reversed' THEN "ours_minor" IS NOT NULL AND "stripe_minor" IS NOT NULL
        AND "ours_minor" <> "stripe_minor"
      WHEN 'payout-reversed' THEN "ours_minor" IS NOT NULL AND "stripe_minor" IS NOT NULL
        AND "ours_minor" <> "stripe_minor"
      ELSE "ours_minor" IS NOT NULL AND "stripe_minor" IS NOT NULL
    END),
  ADD CONSTRAINT "money_check_differences_times_check" CHECK (
    "first_day" <= "last_day" AND "found_at" <= "last_found_at"
    AND ("gone_at" IS NULL OR "gone_at" >= "found_at")),
  ADD CONSTRAINT "money_check_differences_closed_check" CHECK (
    num_nonnulls("closed_at", "closed_by", "close_reason") IN (0, 3)
    AND ("closed_at" IS NULL OR "closed_at" >= "found_at")
    AND ("close_reason" IS NULL OR "close_reason" ~ '^[a-z][a-z-]{1,31}$'));

-- ---------------------------------------------------------------------------------------------
-- Hand-written: guards
-- ---------------------------------------------------------------------------------------------

CREATE TRIGGER "money_check_runs_no_update" BEFORE UPDATE ON "commission_payouts"."money_check_runs"
  FOR EACH ROW EXECUTE FUNCTION "commission_payouts"."reject_mutation"();
CREATE TRIGGER "money_check_runs_no_delete" BEFORE DELETE ON "commission_payouts"."money_check_runs"
  FOR EACH ROW EXECUTE FUNCTION "commission_payouts"."reject_mutation"();
CREATE TRIGGER "money_check_runs_no_truncate" BEFORE TRUNCATE ON "commission_payouts"."money_check_runs"
  FOR EACH STATEMENT EXECUTE FUNCTION "commission_payouts"."reject_mutation"();

-- A difference begins live: it is neither gone nor closed when it is found.
CREATE FUNCTION "commission_payouts"."money_check_differences_guard_insert"() RETURNS trigger
  LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF num_nonnulls(NEW."gone_at", NEW."closed_at", NEW."closed_by", NEW."close_reason") > 0 THEN
    RAISE EXCEPTION 'commission_payouts.money_check_differences: a difference begins live'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;

-- What was found never changes: a difference that grew, or that is back after it was gone, is a new
-- row with its own alert. What moves is when it was last seen and, once each, that it is gone and
-- that an admin closed it.
CREATE FUNCTION "commission_payouts"."money_check_differences_guard_update"() RETURNS trigger
  LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF (to_jsonb(NEW) - ARRAY['last_day', 'last_found_at', 'gone_at', 'closed_at', 'closed_by', 'close_reason'])
     IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['last_day', 'last_found_at', 'gone_at', 'closed_at', 'closed_by', 'close_reason']) THEN
    RAISE EXCEPTION 'commission_payouts.money_check_differences: what was found never changes'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."last_day" < OLD."last_day" OR NEW."last_found_at" < OLD."last_found_at" THEN
    RAISE EXCEPTION 'commission_payouts.money_check_differences: last seen only moves forward'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."gone_at" IS NOT NULL AND NEW."gone_at" IS DISTINCT FROM OLD."gone_at" THEN
    RAISE EXCEPTION 'commission_payouts.money_check_differences: a gone difference stays gone'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."closed_at" IS NOT NULL
     AND ROW(NEW."gone_at", NEW."closed_at", NEW."closed_by", NEW."close_reason")
         IS DISTINCT FROM ROW(OLD."gone_at", OLD."closed_at", OLD."closed_by", OLD."close_reason") THEN
    RAISE EXCEPTION 'commission_payouts.money_check_differences: a closed difference stays closed'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;

CREATE TRIGGER "money_check_differences_guard_insert" BEFORE INSERT ON "commission_payouts"."money_check_differences"
  FOR EACH ROW EXECUTE FUNCTION "commission_payouts"."money_check_differences_guard_insert"();
CREATE TRIGGER "money_check_differences_guard_update" BEFORE UPDATE ON "commission_payouts"."money_check_differences"
  FOR EACH ROW EXECUTE FUNCTION "commission_payouts"."money_check_differences_guard_update"();
CREATE TRIGGER "money_check_differences_no_delete" BEFORE DELETE ON "commission_payouts"."money_check_differences"
  FOR EACH ROW EXECUTE FUNCTION "commission_payouts"."reject_mutation"();
CREATE TRIGGER "money_check_differences_no_truncate" BEFORE TRUNCATE ON "commission_payouts"."money_check_differences"
  FOR EACH STATEMENT EXECUTE FUNCTION "commission_payouts"."reject_mutation"();

-- The same difference with the same values is one row until it is gone: a live one, or one an admin
-- closed, which stays closed however often it is seen.
CREATE UNIQUE INDEX "money_check_differences_found_key"
  ON "commission_payouts"."money_check_differences"
    ("market_id", "check_name", "subject_ref", "subject_type", "kind", "provider_ref",
     "ours_minor", "ours_currency", "ours_state", "stripe_minor", "stripe_currency", "stripe_state")
  NULLS NOT DISTINCT
  WHERE "gone_at" IS NULL;
-- And one set of values at a time is the live one.
CREATE UNIQUE INDEX "money_check_differences_live_key"
  ON "commission_payouts"."money_check_differences"
    ("market_id", "check_name", "subject_ref", "subject_type", "kind", "provider_ref")
  NULLS NOT DISTINCT
  WHERE "gone_at" IS NULL AND "closed_at" IS NULL;
-- The live ones, those not seen for longest first: what is looked at again every night.
CREATE INDEX "money_check_differences_market_id_last_found_at_live_idx"
  ON "commission_payouts"."money_check_differences" ("market_id", "last_found_at", "id")
  WHERE "gone_at" IS NULL AND "closed_at" IS NULL;

-- Grants: a run is added and read; of a difference only when it was seen moves (closing: accounting 1.4).
GRANT SELECT, INSERT ON TABLE "commission_payouts"."money_check_runs" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("last_day", "last_found_at", "gone_at")
  ON TABLE "commission_payouts"."money_check_differences" TO "mondapac_app";
