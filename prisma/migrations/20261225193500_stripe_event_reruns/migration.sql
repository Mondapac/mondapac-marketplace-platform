-- Running a failed Stripe event again (accounting 1.5; docs/design/domain/payments.md 4.14,
-- docs/design/data/payments.md). `attempts_base` is what `attempts` was when an admin last put the
-- event back in the queue: the tries of this round are `attempts - attempts_base`, so `attempts`
-- only ever grows and an old run can never write the outcome of a newer one.
-- Short locks: the new column has a constant default, and its CHECK is added NOT VALID; the next
-- migration (20261225193510) validates it.
SET lock_timeout = '5s';

-- AlterTable
ALTER TABLE "payments"."stripe_events"
  ADD COLUMN "attempts_base" INTEGER NOT NULL DEFAULT 0,
  ADD CONSTRAINT "stripe_events_attempts_base_check"
    CHECK ("attempts_base" >= 0 AND "attempts_base" <= "attempts") NOT VALID;

-- CreateTable
CREATE TABLE "payments"."stripe_event_reruns" (
    "market_id" VARCHAR(8) NOT NULL,
    "id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "attempts_before" INTEGER NOT NULL,
    "requested_by" UUID NOT NULL,
    "requested_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "stripe_event_reruns_pkey" PRIMARY KEY ("market_id","id")
);

-- CreateIndex: one failed round is run again once.
CREATE UNIQUE INDEX "stripe_event_reruns_market_id_event_id_attempts_before_key" ON "payments"."stripe_event_reruns"("market_id", "event_id", "attempts_before");

-- AddForeignKey
ALTER TABLE "payments"."stripe_event_reruns" ADD CONSTRAINT "stripe_event_reruns_market_id_event_id_fkey" FOREIGN KEY ("market_id", "event_id") REFERENCES "payments"."stripe_events"("market_id", "event_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written value checks.
ALTER TABLE "payments"."stripe_event_reruns"
  ADD CONSTRAINT "stripe_event_reruns_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "stripe_event_reruns_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "stripe_event_reruns_attempts_before_check" CHECK ("attempts_before" >= 0);

-- Who ran which event again is written once and stays, for every role.
CREATE FUNCTION "payments"."stripe_event_reruns_reject_mutation"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'payments.stripe_event_reruns: a rerun is never changed or removed'
    USING ERRCODE = 'restrict_violation';
END; $$;
CREATE TRIGGER "stripe_event_reruns_no_change" BEFORE UPDATE OR DELETE ON "payments"."stripe_event_reruns"
  FOR EACH ROW EXECUTE FUNCTION "payments"."stripe_event_reruns_reject_mutation"();
CREATE TRIGGER "stripe_event_reruns_no_truncate" BEFORE TRUNCATE ON "payments"."stripe_event_reruns"
  FOR EACH STATEMENT EXECUTE FUNCTION "payments"."stripe_event_reruns_reject_mutation"();

-- Grants
GRANT UPDATE ("attempts_base") ON TABLE "payments"."stripe_events" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "payments"."stripe_event_reruns" TO "mondapac_app";
