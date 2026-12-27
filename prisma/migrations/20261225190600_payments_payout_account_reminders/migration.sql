-- The reminders an admin asks for when a seller's payout account is not finished (accounting 2.2;
-- docs/design/data/payments.md): one per seller and day of the Market, never changed or removed.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "payments"."payout_account_reminders" (
    "market_id" VARCHAR(8) NOT NULL,
    "id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "sent_on" DATE NOT NULL,
    "sent_at" TIMESTAMPTZ(6) NOT NULL,
    "sent_by" UUID NOT NULL,

    CONSTRAINT "payout_account_reminders_pkey" PRIMARY KEY ("market_id","id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payout_account_reminders_market_id_seller_id_sent_on_key" ON "payments"."payout_account_reminders"("market_id", "seller_id", "sent_on");

-- Hand-written: the value checks every payments table has, and a day that is the instant's own day
-- in some time zone (zones run from UTC-12 to UTC+14).
ALTER TABLE "payments"."payout_account_reminders"
  ADD CONSTRAINT "payout_account_reminders_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "payout_account_reminders_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "payout_account_reminders_sent_on_check" CHECK (
    "sent_on" BETWEEN (("sent_at" AT TIME ZONE 'UTC') - INTERVAL '12 hours')::date
                  AND (("sent_at" AT TIME ZONE 'UTC') + INTERVAL '14 hours')::date);

-- What an admin asked for stays as it was, for every role.
CREATE FUNCTION "payments"."payout_account_reminders_reject_mutation"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'payments.payout_account_reminders: a reminder is never changed or removed'
    USING ERRCODE = 'restrict_violation';
END; $$;
CREATE TRIGGER "payout_account_reminders_no_change" BEFORE UPDATE OR DELETE ON "payments"."payout_account_reminders"
  FOR EACH ROW EXECUTE FUNCTION "payments"."payout_account_reminders_reject_mutation"();
CREATE TRIGGER "payout_account_reminders_no_truncate" BEFORE TRUNCATE ON "payments"."payout_account_reminders"
  FOR EACH STATEMENT EXECUTE FUNCTION "payments"."payout_account_reminders_reject_mutation"();

GRANT SELECT, INSERT ON TABLE "payments"."payout_account_reminders" TO "mondapac_app";
