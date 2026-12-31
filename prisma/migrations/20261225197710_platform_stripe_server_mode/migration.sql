-- Which mode of Stripe this database belongs to (ADR-0086 decision 5): one row, written once at the
-- first start and compared at every start. A new table only.
SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "platform"."stripe_server_mode" (
    "only_row" BOOLEAN NOT NULL DEFAULT true,
    "mode" TEXT NOT NULL,
    "account_id" TEXT,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "stripe_server_mode_pkey" PRIMARY KEY ("only_row")
);

ALTER TABLE "platform"."stripe_server_mode"
  ADD CONSTRAINT "stripe_server_mode_only_row_check" CHECK ("only_row"),
  ADD CONSTRAINT "stripe_server_mode_mode_check" CHECK ("mode" IN ('test', 'live')),
  -- A live database names the platform's own Stripe account; in test mode nothing compares it.
  ADD CONSTRAINT "stripe_server_mode_account_check" CHECK (
    ("mode" = 'live') = ("account_id" IS NOT NULL)
    AND "account_id" ~ '^acct_[A-Za-z0-9]{8,64}$');

-- The mode never changes and the row never goes, for the owner too. The owner may write another
-- account (docs/security/runbooks/stripe-live.md); the application may write nothing after the insert.
CREATE FUNCTION "platform"."stripe_server_mode_guard"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW."mode" = OLD."mode" AND NEW."only_row" = OLD."only_row" THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'platform.stripe_server_mode: % is not allowed', TG_OP
    USING ERRCODE = 'restrict_violation';
END; $$;
CREATE TRIGGER "stripe_server_mode_guard" BEFORE UPDATE OR DELETE ON "platform"."stripe_server_mode"
  FOR EACH ROW EXECUTE FUNCTION "platform"."stripe_server_mode_guard"();
CREATE TRIGGER "stripe_server_mode_no_truncate" BEFORE TRUNCATE ON "platform"."stripe_server_mode"
  FOR EACH STATEMENT EXECUTE FUNCTION "platform"."stripe_server_mode_guard"();

-- Live mode was never on before this migration, so whatever names an object at Stripe is of test mode.
-- Read once, here; no code of `platform` reads another module's tables. An empty database gets its row
-- from the first start.
INSERT INTO "platform"."stripe_server_mode" ("mode", "recorded_at")
SELECT 'test', now()
 WHERE EXISTS (SELECT 1 FROM "ordering"."orders")
    OR EXISTS (SELECT 1 FROM "payments"."connected_accounts")
    OR EXISTS (SELECT 1 FROM "payments"."stripe_events");

GRANT SELECT, INSERT ON TABLE "platform"."stripe_server_mode" TO "mondapac_app";
