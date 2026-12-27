-- The journal of payout money (accounting 1.2; docs/design/data/commission-payouts.md 3.3a,
-- docs/design/domain/commission-payouts.md 4.2 and 4.11a). One balanced row for each time the money
-- of a payout moves between the accounts: owed to the seller (payable), sent to Stripe and not
-- confirmed yet (in transit), owed by the seller (receivable) and the platform's Stripe balance
-- (cash). A debit is positive, a credit negative, and a row adds up to zero.
--
-- The rows of a payout's own states are written by triggers on `payouts`, so no code path can move
-- a payout without them. The application writes the two late kinds: a transfer that reached the
-- seller after its payout ended as not sent, and money of it that Stripe took back.
--
-- One transaction. New payouts and changes of a payout wait while the stored payouts are read into
-- the journal: one row or two for each payout, about 35 seconds for 500,000 paid ones (measured). A
-- payout write that waits longer than the API's lock timeout fails and is tried again, so run this
-- while no payout run is due. Reads go on.
--
-- RELEASE GATE: live seller payouts stay closed until every API and worker node runs the version of
-- this migration. A node before it does not take a late transfer off the next payout.
SET lock_timeout = '5s';
SET statement_timeout = '120s';

LOCK TABLE "commission_payouts"."payouts" IN SHARE ROW EXCLUSIVE MODE;

-- CreateTable
CREATE TABLE "commission_payouts"."payout_postings" (
    "market_id" VARCHAR(8) NOT NULL,
    "payout_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "seq" SMALLINT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "payable_minor" BIGINT NOT NULL,
    "in_transit_minor" BIGINT NOT NULL,
    "receivable_minor" BIGINT NOT NULL,
    "cash_minor" BIGINT NOT NULL,
    "transfer_execution_id" UUID,
    "posted_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "payout_postings_pkey" PRIMARY KEY ("market_id","payout_id","kind","seq")
);

-- AddForeignKey
ALTER TABLE "commission_payouts"."payout_postings" ADD CONSTRAINT "payout_postings_payout_fkey" FOREIGN KEY ("market_id", "payout_id", "seller_id", "currency") REFERENCES "commission_payouts"."payouts"("market_id", "id", "seller_id", "currency") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- ---------------------------------------------------------------------------------------------
-- Hand-written: checks
-- ---------------------------------------------------------------------------------------------

ALTER TABLE "commission_payouts"."payout_postings"
  ADD CONSTRAINT "payout_postings_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "payout_postings_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "payout_postings_kind_check" CHECK ("kind" IN
    ('payout-instructed', 'payout-netting', 'payout-unwound', 'transfer-settled',
     'transfer-after-abandon', 'late-transfer-returned')),
  -- Each kind happens once to a payout; only a late transfer can be taken back in several steps.
  ADD CONSTRAINT "payout_postings_seq_check" CHECK (
    "seq" = 1 OR ("kind" = 'late-transfer-returned' AND "seq" > 1)),
  ADD CONSTRAINT "payout_postings_balance_check" CHECK (
    "payable_minor" + "in_transit_minor" + "receivable_minor" + "cash_minor" = 0),
  -- The accounts each kind touches, and in which direction. A kind without a line here is refused.
  ADD CONSTRAINT "payout_postings_accounts_check" CHECK (
    CASE "kind"
      WHEN 'payout-instructed' THEN
        "payable_minor" > 0 AND "in_transit_minor" < 0 AND "receivable_minor" <= 0 AND "cash_minor" = 0
      WHEN 'payout-netting' THEN
        "payable_minor" > 0 AND "in_transit_minor" = 0 AND "receivable_minor" < 0 AND "cash_minor" = 0
      WHEN 'payout-unwound' THEN
        "payable_minor" < 0 AND "in_transit_minor" > 0 AND "receivable_minor" >= 0 AND "cash_minor" = 0
      WHEN 'transfer-settled' THEN
        "payable_minor" = 0 AND "in_transit_minor" > 0 AND "receivable_minor" = 0 AND "cash_minor" < 0
      WHEN 'transfer-after-abandon' THEN
        "payable_minor" = 0 AND "in_transit_minor" = 0 AND "receivable_minor" > 0 AND "cash_minor" < 0
      WHEN 'late-transfer-returned' THEN
        "payable_minor" = 0 AND "in_transit_minor" = 0 AND "receivable_minor" < 0 AND "cash_minor" > 0
      ELSE false
    END),
  -- payments' transfer is named exactly where money left or came back.
  ADD CONSTRAINT "payout_postings_transfer_check" CHECK (
    ("transfer_execution_id" IS NOT NULL)
      = ("kind" IN ('transfer-settled', 'transfer-after-abandon', 'late-transfer-returned')));

-- ---------------------------------------------------------------------------------------------
-- Hand-written: guards
-- ---------------------------------------------------------------------------------------------

-- A posting says what its payout says: the same tenant and amounts, in a state the payout is in or
-- has gone through. What payments knows (that a late transfer really happened, and how much of it
-- was reversed) is the application's to check; the database keeps it within the payout's amount.
CREATE FUNCTION "commission_payouts"."payout_postings_guard_insert"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  p record;
  late_transfer uuid;
  returned bigint;
  last_seq smallint;
BEGIN
  -- The lock puts two returns of one late transfer one after the other.
  SELECT * INTO p FROM "commission_payouts"."payouts"
   WHERE "market_id" = NEW."market_id" AND "id" = NEW."payout_id"
     FOR NO KEY UPDATE;
  IF NOT FOUND OR p."tenant_id" <> NEW."tenant_id" THEN
    RAISE EXCEPTION 'commission_payouts.payout_postings: a posting belongs to a payout of its Market and tenant'
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF NEW."kind" = 'payout-instructed' THEN
    IF p."state" NOT IN ('instructing', 'instructed', 'paid', 'failed', 'not-sent')
       OR NEW."payable_minor" <> p."gross_minor" OR NEW."in_transit_minor" <> -p."transfer_minor"
       OR NEW."receivable_minor" <> -p."netted_minor" THEN
      RAISE EXCEPTION 'commission_payouts.payout_postings: not the money of an instructed payout'
        USING ERRCODE = 'restrict_violation';
    END IF;
  ELSIF NEW."kind" = 'payout-netting' THEN
    IF p."state" <> 'settled-by-netting' OR NEW."payable_minor" <> p."gross_minor"
       OR NEW."receivable_minor" <> -p."netted_minor" THEN
      RAISE EXCEPTION 'commission_payouts.payout_postings: not the money of a payout settled by netting'
        USING ERRCODE = 'restrict_violation';
    END IF;
  ELSIF NEW."kind" = 'payout-unwound' THEN
    IF p."state" NOT IN ('not-sent', 'failed') OR NEW."payable_minor" <> -p."gross_minor"
       OR NEW."in_transit_minor" <> p."transfer_minor" OR NEW."receivable_minor" <> p."netted_minor" THEN
      RAISE EXCEPTION 'commission_payouts.payout_postings: not the money of a payout that ended without paying'
        USING ERRCODE = 'restrict_violation';
    END IF;
  ELSIF NEW."kind" = 'transfer-settled' THEN
    IF p."state" <> 'paid' OR NEW."in_transit_minor" <> p."transfer_minor"
       OR NEW."transfer_execution_id" IS DISTINCT FROM p."transfer_execution_id" THEN
      RAISE EXCEPTION 'commission_payouts.payout_postings: not the transfer of a paid payout'
        USING ERRCODE = 'restrict_violation';
    END IF;
  ELSIF NEW."kind" = 'transfer-after-abandon' THEN
    -- A payout that keeps a transfer of its own accounts for it by its states.
    IF p."state" <> 'not-sent' OR NEW."receivable_minor" <> p."transfer_minor"
       OR EXISTS (SELECT 1 FROM "commission_payouts"."payouts" o
                   WHERE o."market_id" = NEW."market_id"
                     AND o."transfer_execution_id" = NEW."transfer_execution_id") THEN
      RAISE EXCEPTION 'commission_payouts.payout_postings: not a late transfer of a payout that was not sent'
        USING ERRCODE = 'restrict_violation';
    END IF;
  ELSIF NEW."kind" = 'late-transfer-returned' THEN
    SELECT "transfer_execution_id" INTO late_transfer
      FROM "commission_payouts"."payout_postings"
     WHERE "market_id" = NEW."market_id" AND "payout_id" = NEW."payout_id"
       AND "kind" = 'transfer-after-abandon';
    SELECT COALESCE(SUM("cash_minor"), 0), COALESCE(MAX("seq"), 0) INTO returned, last_seq
      FROM "commission_payouts"."payout_postings"
     WHERE "market_id" = NEW."market_id" AND "payout_id" = NEW."payout_id"
       AND "kind" = 'late-transfer-returned';
    IF late_transfer IS DISTINCT FROM NEW."transfer_execution_id" OR NEW."seq" <> last_seq + 1
       OR returned + NEW."cash_minor" > p."transfer_minor" THEN
      RAISE EXCEPTION 'commission_payouts.payout_postings: not a return of this late transfer, or more than it carried'
        USING ERRCODE = 'restrict_violation';
    END IF;
  ELSE
    RAISE EXCEPTION 'commission_payouts.payout_postings: % is not a kind of posting', NEW."kind"
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;

CREATE TRIGGER "payout_postings_guard_insert" BEFORE INSERT ON "commission_payouts"."payout_postings"
  FOR EACH ROW EXECUTE FUNCTION "commission_payouts"."payout_postings_guard_insert"();
CREATE TRIGGER "payout_postings_no_update" BEFORE UPDATE ON "commission_payouts"."payout_postings"
  FOR EACH ROW EXECUTE FUNCTION "commission_payouts"."reject_mutation"();
CREATE TRIGGER "payout_postings_no_delete" BEFORE DELETE ON "commission_payouts"."payout_postings"
  FOR EACH ROW EXECUTE FUNCTION "commission_payouts"."reject_mutation"();
CREATE TRIGGER "payout_postings_no_truncate" BEFORE TRUNCATE ON "commission_payouts"."payout_postings"
  FOR EACH STATEMENT EXECUTE FUNCTION "commission_payouts"."reject_mutation"();

-- The posting of the state a payout has just entered. A payout that waits (pending, for approval,
-- queued, approved) or is voided has moved no money and posts nothing.
CREATE FUNCTION "commission_payouts"."payouts_write_posting"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  INSERT INTO "commission_payouts"."payout_postings"
    ("market_id", "payout_id", "kind", "seq", "tenant_id", "seller_id", "currency",
     "payable_minor", "in_transit_minor", "receivable_minor", "cash_minor",
     "transfer_execution_id", "posted_at")
  SELECT NEW."market_id", NEW."id", k."kind", 1, NEW."tenant_id", NEW."seller_id", NEW."currency",
         k."payable", k."in_transit", k."receivable", k."cash", k."transfer", k."posted_at"
    FROM (VALUES
      ('instructing', 'payout-instructed',
        NEW."gross_minor", -NEW."transfer_minor", -NEW."netted_minor", 0::bigint,
        NULL::uuid, NEW."instructing_at"),
      ('settled-by-netting', 'payout-netting',
        NEW."gross_minor", 0, -NEW."netted_minor", 0, NULL, NEW."state_changed_at"),
      ('not-sent', 'payout-unwound',
        -NEW."gross_minor", NEW."transfer_minor", NEW."netted_minor", 0, NULL, NEW."state_changed_at"),
      ('failed', 'payout-unwound',
        -NEW."gross_minor", NEW."transfer_minor", NEW."netted_minor", 0, NULL, NEW."state_changed_at"),
      ('paid', 'transfer-settled',
        0, NEW."transfer_minor", 0, -NEW."transfer_minor",
        NEW."transfer_execution_id", NEW."state_changed_at")
    ) AS k ("state", "kind", "payable", "in_transit", "receivable", "cash", "transfer", "posted_at")
   WHERE k."state" = NEW."state";
  RETURN NULL;
END; $$;

CREATE TRIGGER "payouts_write_posting_insert" AFTER INSERT ON "commission_payouts"."payouts"
  FOR EACH ROW EXECUTE FUNCTION "commission_payouts"."payouts_write_posting"();
-- The fence of a payout rewrites its row in the same state: that is not a movement of money.
CREATE TRIGGER "payouts_write_posting_update" AFTER UPDATE OF "state" ON "commission_payouts"."payouts"
  FOR EACH ROW WHEN (OLD."state" <> NEW."state")
  EXECUTE FUNCTION "commission_payouts"."payouts_write_posting"();

-- ---------------------------------------------------------------------------------------------
-- Data: the postings of the payouts stored before this migration, through the same guard
-- ---------------------------------------------------------------------------------------------

INSERT INTO "commission_payouts"."payout_postings"
  ("market_id", "payout_id", "kind", "seq", "tenant_id", "seller_id", "currency",
   "payable_minor", "in_transit_minor", "receivable_minor", "cash_minor",
   "transfer_execution_id", "posted_at")
SELECT "market_id", "id", 'payout-instructed', 1, "tenant_id", "seller_id", "currency",
       "gross_minor", -"transfer_minor", -"netted_minor", 0, NULL::uuid, "instructing_at"
  FROM "commission_payouts"."payouts"
 WHERE "state" IN ('instructing', 'instructed', 'paid', 'failed', 'not-sent')
UNION ALL
SELECT "market_id", "id", 'payout-netting', 1, "tenant_id", "seller_id", "currency",
       "gross_minor", 0, -"netted_minor", 0, NULL::uuid, "state_changed_at"
  FROM "commission_payouts"."payouts" WHERE "state" = 'settled-by-netting'
UNION ALL
SELECT "market_id", "id", 'payout-unwound', 1, "tenant_id", "seller_id", "currency",
       -"gross_minor", "transfer_minor", "netted_minor", 0, NULL::uuid, "state_changed_at"
  FROM "commission_payouts"."payouts" WHERE "state" IN ('failed', 'not-sent')
UNION ALL
SELECT "market_id", "id", 'transfer-settled', 1, "tenant_id", "seller_id", "currency",
       0, "transfer_minor", 0, -"transfer_minor", "transfer_execution_id", "state_changed_at"
  FROM "commission_payouts"."payouts" WHERE "state" = 'paid';

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "commission_payouts"."payouts" p
      LEFT JOIN "commission_payouts"."payout_postings" j
        ON j."market_id" = p."market_id" AND j."payout_id" = p."id"
     GROUP BY p."market_id", p."id", p."state"
    HAVING count(j."kind") <> CASE
      WHEN p."state" IN ('instructing', 'instructed', 'settled-by-netting') THEN 1
      WHEN p."state" IN ('paid', 'failed', 'not-sent') THEN 2
      ELSE 0 END) THEN
    RAISE EXCEPTION 'a stored payout has no complete journal';
  END IF;
END; $$;

-- What a seller owes from late transfers, read with every payout plan; the rows are few.
CREATE INDEX "payout_postings_market_id_seller_id_late_idx"
  ON "commission_payouts"."payout_postings" ("market_id", "seller_id")
  INCLUDE ("currency", "receivable_minor")
  WHERE "kind" IN ('transfer-after-abandon', 'late-transfer-returned');
-- One transfer leaves the platform once: settled by the payout that holds it, or late for the one that
-- was given up, never both and never twice.
CREATE UNIQUE INDEX "payout_postings_market_id_transfer_execution_id_key"
  ON "commission_payouts"."payout_postings" ("market_id", "transfer_execution_id")
  WHERE "kind" IN ('transfer-settled', 'transfer-after-abandon');

-- Grants: a posting is added and read, never changed.
GRANT SELECT, INSERT ON TABLE "commission_payouts"."payout_postings" TO "mondapac_app";
