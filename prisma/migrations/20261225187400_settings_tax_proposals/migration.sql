-- Tax settings (ADR-0073 decisions 6.2 and 10; tax section PR 1.1).
--   settings.tax_setting_proposals: a new value for a tax control that waits for its two-step code. The
--   code names the row and the setting's version it was made on. Closed once (applied, withdrawn or
--   replaced), never changed otherwise and never deleted. A new, empty table: no backfill and no lock on
--   an existing one.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;

-- CreateTable
CREATE TABLE "settings"."tax_setting_proposals" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "id" UUID NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "value" VARCHAR(16) NOT NULL,
    "seen_version" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "proposed_at" TIMESTAMPTZ(6) NOT NULL,
    "proposed_by_account_id" UUID NOT NULL,
    "state" VARCHAR(16) NOT NULL,
    "closed_at" TIMESTAMPTZ(6),
    "closed_by_account_id" UUID,

    CONSTRAINT "tax_setting_proposals_pkey" PRIMARY KEY ("market_id","id")
);

-- Hand-written: one open proposal per setting, the shape rules, and the guard.
CREATE UNIQUE INDEX "tax_setting_proposals_open_key" ON "settings"."tax_setting_proposals"
  ("market_id", "code") WHERE "state" = 'open';

ALTER TABLE "settings"."tax_setting_proposals"
  ADD CONSTRAINT "tax_setting_proposals_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "tax_setting_proposals_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "tax_setting_proposals_value_check" CHECK (
    ("code" = 'tax-difference-days' AND "value" ~ '^([0-9]|[12][0-9]|30)$')
    OR ("code" = 'tax-second-admin' AND "value" IN ('off', 'on'))),
  ADD CONSTRAINT "tax_setting_proposals_seen_version_check" CHECK ("seen_version" >= 0),
  ADD CONSTRAINT "tax_setting_proposals_reason_check" CHECK (
    char_length("reason") BETWEEN 1 AND 500 AND "reason" = btrim("reason")),
  ADD CONSTRAINT "tax_setting_proposals_state_check" CHECK (
    "state" IN ('open', 'applied', 'withdrawn', 'replaced')),
  ADD CONSTRAINT "tax_setting_proposals_closed_check" CHECK (
    ("state" = 'open') = ("closed_at" IS NULL)
    AND ("closed_at" IS NULL) = ("closed_by_account_id" IS NULL));

-- What the two-step code covers cannot change under it.
CREATE FUNCTION "settings"."tax_setting_proposals_guard_update"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF OLD."state" <> 'open' OR NEW."state" = 'open' THEN
    RAISE EXCEPTION 'settings.tax_setting_proposals: a proposal is closed once'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF (NEW."market_id", NEW."tenant_id", NEW."id", NEW."code", NEW."value", NEW."seen_version",
      NEW."reason", NEW."proposed_at", NEW."proposed_by_account_id")
     IS DISTINCT FROM
     (OLD."market_id", OLD."tenant_id", OLD."id", OLD."code", OLD."value", OLD."seen_version",
      OLD."reason", OLD."proposed_at", OLD."proposed_by_account_id") THEN
    RAISE EXCEPTION 'settings.tax_setting_proposals: a proposal never changes'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;

CREATE TRIGGER "tax_setting_proposals_guard_update" BEFORE UPDATE ON "settings"."tax_setting_proposals"
  FOR EACH ROW EXECUTE FUNCTION "settings"."tax_setting_proposals_guard_update"();
CREATE TRIGGER "tax_setting_proposals_no_delete" BEFORE DELETE ON "settings"."tax_setting_proposals"
  FOR EACH ROW EXECUTE FUNCTION "settings"."reject_mutation"();
CREATE TRIGGER "tax_setting_proposals_no_truncate" BEFORE TRUNCATE ON "settings"."tax_setting_proposals"
  FOR EACH STATEMENT EXECUTE FUNCTION "settings"."reject_mutation"();

-- Grants (database-designer): rows are added and closed, never changed otherwise or deleted.
GRANT SELECT, INSERT, UPDATE ("state", "closed_at", "closed_by_account_id")
  ON TABLE "settings"."tax_setting_proposals" TO "mondapac_app";

COMMIT;
