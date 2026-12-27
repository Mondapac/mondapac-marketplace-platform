-- What a payout went through (accounting 1.6; docs/design/data/commission-payouts.md 3.7): one row
-- for each state it entered, with the time, the admin who approved it and why it ended. A person
-- reads it on the payout's page. The time and the admin are what the application wrote on the payout.
--
-- Triggers on `payouts` write it as the owner of the table (SECURITY DEFINER), and the application
-- may only read it: no code path can move a payout without a row, or add, change or remove one later.
--
-- One transaction. New payouts and changes of a payout wait while the stored payouts are read into
-- the history; reads go on. A payout write that waits longer than the API's lock timeout fails and is
-- tried again, so run this while no payout run is due.
SET lock_timeout = '5s';
SET statement_timeout = '120s';

LOCK TABLE "commission_payouts"."payouts" IN SHARE ROW EXCLUSIVE MODE;

-- CreateTable
CREATE TABLE "commission_payouts"."payout_state_history" (
    "market_id" VARCHAR(8) NOT NULL,
    "payout_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "from_state" TEXT,
    "to_state" TEXT NOT NULL,
    "actor_kind" TEXT NOT NULL,
    "actor_account_id" UUID,
    "code" TEXT,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "backfilled" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "payout_state_history_pkey" PRIMARY KEY ("market_id","payout_id","version")
);

-- AddForeignKey
ALTER TABLE "commission_payouts"."payout_state_history" ADD CONSTRAINT "payout_state_history_payout_fkey" FOREIGN KEY ("market_id", "payout_id", "seller_id", "currency") REFERENCES "commission_payouts"."payouts"("market_id", "id", "seller_id", "currency") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- ---------------------------------------------------------------------------------------------
-- Hand-written: checks
-- ---------------------------------------------------------------------------------------------

ALTER TABLE "commission_payouts"."payout_state_history"
  ADD CONSTRAINT "payout_state_history_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "payout_state_history_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "payout_state_history_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "payout_state_history_states_check" CHECK (
    "to_state" IN ('pending', 'awaiting-approval', 'queued', 'approved', 'instructing', 'instructed',
                   'paid', 'failed', 'not-sent', 'voided', 'settled-by-netting')
    AND ("from_state" IS NULL OR "from_state" <> "to_state")),
  -- Only an approval is a person's: every other step is the system's.
  ADD CONSTRAINT "payout_state_history_actor_check" CHECK (
    ("actor_kind" = 'system' AND "actor_account_id" IS NULL)
    OR ("actor_kind" = 'admin' AND "actor_account_id" IS NOT NULL AND "to_state" = 'approved')),
  ADD CONSTRAINT "payout_state_history_code_check" CHECK (
    "code" IS NULL OR "to_state" IN ('failed', 'not-sent', 'voided')),
  -- A step read from a stored payout does not know the state before it.
  ADD CONSTRAINT "payout_state_history_backfilled_check" CHECK (NOT "backfilled" OR "from_state" IS NULL);

-- ---------------------------------------------------------------------------------------------
-- Data: what the payouts stored before this migration still know. The steps whose time nobody kept
-- (sent before it was paid, a later part of a split released) are left out, never guessed.
-- ---------------------------------------------------------------------------------------------

INSERT INTO "commission_payouts"."payout_state_history"
  ("market_id", "payout_id", "version", "tenant_id", "seller_id", "currency", "to_state",
   "actor_kind", "actor_account_id", "code", "occurred_at", "backfilled")
SELECT p."market_id", p."id", s."version", p."tenant_id", p."seller_id", p."currency", s."state",
       CASE WHEN s."admin" IS NULL THEN 'system' ELSE 'admin' END, s."admin", s."code", s."at", true
  FROM "commission_payouts"."payouts" p
 CROSS JOIN LATERAL (
   -- The state it is in.
   SELECT p."version", p."state",
          CASE WHEN p."state" = 'approved' AND COALESCE(p."part_no", 1) = 1 THEN p."approved_by" END AS "admin",
          CASE WHEN p."state" IN ('failed', 'not-sent', 'voided') THEN p."outcome_code" END AS "code",
          CASE WHEN p."state" = 'instructing' THEN p."instructing_at" ELSE p."state_changed_at" END AS "at"
   UNION ALL
   -- The one it was made in.
   SELECT 1,
          CASE WHEN p."transfer_minor" = 0 THEN 'settled-by-netting'
               WHEN p."part_no" > 1 THEN 'queued'
               WHEN p."approval_mode" = 'MANUAL' THEN 'awaiting-approval'
               ELSE 'instructing' END,
          NULL, NULL, p."created_at"
    WHERE p."version" > 1
      -- Still in it: the fence of a payout being sent, and the approval of a queued part, rewrote
      -- its row in the same state.
      AND p."state" <> 'queued'
      AND NOT (p."state" = 'instructing' AND p."approval_mode" = 'AUTO')
   UNION ALL
   -- Its approval. The later parts of a split were marked with it and stayed queued.
   SELECT 2, 'approved', p."approved_by", NULL, p."approved_at"
    WHERE p."version" > 2 AND p."approved_by" IS NOT NULL AND COALESCE(p."part_no", 1) = 1
   UNION ALL
   -- When it was sent off.
   SELECT s."version", 'instructing', NULL, NULL, p."instructing_at"
     FROM (SELECT CASE WHEN p."part_no" > 1 THEN 4 ELSE 3 END AS "version") s
    WHERE p."version" > s."version" AND p."approved_by" IS NOT NULL
      AND p."instructing_at" IS NOT NULL AND p."state" <> 'instructing'
 ) s;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "commission_payouts"."payouts" p
     WHERE NOT EXISTS (SELECT 1 FROM "commission_payouts"."payout_state_history" h
                        WHERE h."market_id" = p."market_id" AND h."payout_id" = p."id"
                          AND h."version" = p."version" AND h."to_state" = p."state")) THEN
    RAISE EXCEPTION 'a stored payout has no history of the state it is in';
  END IF;
END; $$;

-- ---------------------------------------------------------------------------------------------
-- Hand-written: triggers
-- ---------------------------------------------------------------------------------------------

CREATE TRIGGER "payout_state_history_no_update" BEFORE UPDATE ON "commission_payouts"."payout_state_history"
  FOR EACH ROW EXECUTE FUNCTION "commission_payouts"."reject_mutation"();
CREATE TRIGGER "payout_state_history_no_delete" BEFORE DELETE ON "commission_payouts"."payout_state_history"
  FOR EACH ROW EXECUTE FUNCTION "commission_payouts"."reject_mutation"();
CREATE TRIGGER "payout_state_history_no_truncate" BEFORE TRUNCATE ON "commission_payouts"."payout_state_history"
  FOR EACH STATEMENT EXECUTE FUNCTION "commission_payouts"."reject_mutation"();

-- SECURITY DEFINER, so that the application needs no INSERT on the history. It takes nothing from
-- the caller but the payout row that was just written, and that row passed the guards of `payouts`.
CREATE FUNCTION "commission_payouts"."payouts_write_history"() RETURNS trigger LANGUAGE plpgsql
  SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  before text := CASE WHEN TG_OP = 'UPDATE' THEN OLD."state" END;
  -- The next part of a split starts by itself, under the approval of the first.
  admin uuid := CASE WHEN before = 'awaiting-approval' AND NEW."state" = 'approved'
                     THEN NEW."approved_by" END;
BEGIN
  INSERT INTO "commission_payouts"."payout_state_history"
    ("market_id", "payout_id", "version", "tenant_id", "seller_id", "currency", "from_state",
     "to_state", "actor_kind", "actor_account_id", "code", "occurred_at")
  VALUES
    (NEW."market_id", NEW."id", NEW."version", NEW."tenant_id", NEW."seller_id", NEW."currency",
     before, NEW."state",
     CASE WHEN admin IS NULL THEN 'system' ELSE 'admin' END, admin,
     CASE WHEN NEW."state" IN ('failed', 'not-sent', 'voided') THEN NEW."outcome_code" END,
     NEW."state_changed_at");
  RETURN NULL;
END; $$;
-- Its triggers fire without EXECUTE; nobody else may attach it to a table of their own.
REVOKE ALL ON FUNCTION "commission_payouts"."payouts_write_history"() FROM PUBLIC;

CREATE TRIGGER "payouts_write_history_insert" AFTER INSERT ON "commission_payouts"."payouts"
  FOR EACH ROW EXECUTE FUNCTION "commission_payouts"."payouts_write_history"();
-- A row rewritten in the same state (the fence, the approval of a queued part) is not a step.
CREATE TRIGGER "payouts_write_history_update" AFTER UPDATE OF "state" ON "commission_payouts"."payouts"
  FOR EACH ROW WHEN (OLD."state" <> NEW."state")
  EXECUTE FUNCTION "commission_payouts"."payouts_write_history"();

-- Grants: the application reads the history and never writes it.
GRANT SELECT ON TABLE "commission_payouts"."payout_state_history" TO "mondapac_app";
