-- Before live card payments (docs/design/domain/payments.md 4.9, 4.13, 4.14).
-- 1. Stripe's two appeal statuses of a dispute.
-- 2. The rows of disputes whose money moved on a day, for the nightly money check.
-- 3. An admin's "Reviewed" on a refused card payment event: who, when and a note, written once.
--
-- `disputes` holds at most some hundred rows, so the wider CHECK is validated and the two partial
-- indexes are built at once. `stripe_events` keeps its shape; the foreign key to it only blocks its
-- writes for the moment this migration runs.
SET lock_timeout = '5s';

ALTER TABLE "payments"."disputes"
  DROP CONSTRAINT "disputes_status_check",
  ADD CONSTRAINT "disputes_status_check" CHECK ("status" IN ('warning_needs_response',
    'warning_under_review', 'warning_closed', 'needs_response', 'under_review',
    'appeal_needs_response', 'appeal_under_review', 'won', 'lost', 'prevented'));

CREATE INDEX "disputes_market_id_funds_withdrawn_at_id_idx"
  ON "payments"."disputes" ("market_id", "funds_withdrawn_at", "id") WHERE "funds_withdrawn";
CREATE INDEX "disputes_market_id_funds_reinstated_at_id_idx"
  ON "payments"."disputes" ("market_id", "funds_reinstated_at", "id") WHERE "funds_reinstated";

-- CreateTable
CREATE TABLE "payments"."stripe_event_reviews" (
    "market_id" VARCHAR(8) NOT NULL,
    "id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "note" TEXT NOT NULL,
    "reviewed_by" UUID NOT NULL,
    "reviewed_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "stripe_event_reviews_pkey" PRIMARY KEY ("market_id","id")
);

-- CreateIndex: an event is reviewed once.
CREATE UNIQUE INDEX "stripe_event_reviews_market_id_event_id_key" ON "payments"."stripe_event_reviews"("market_id", "event_id");

-- AddForeignKey
ALTER TABLE "payments"."stripe_event_reviews" ADD CONSTRAINT "stripe_event_reviews_market_id_event_id_fkey" FOREIGN KEY ("market_id", "event_id") REFERENCES "payments"."stripe_events"("market_id", "event_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written value checks.
ALTER TABLE "payments"."stripe_event_reviews"
  ADD CONSTRAINT "stripe_event_reviews_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "stripe_event_reviews_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "stripe_event_reviews_note_check" CHECK (
    char_length("note") BETWEEN 1 AND 500 AND "note" = btrim("note"));

-- Who looked at which event is written once and stays, for every role.
CREATE FUNCTION "payments"."stripe_event_reviews_reject_mutation"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'payments.stripe_event_reviews: a review is never changed or removed'
    USING ERRCODE = 'restrict_violation';
END; $$;
CREATE TRIGGER "stripe_event_reviews_no_change" BEFORE UPDATE OR DELETE ON "payments"."stripe_event_reviews"
  FOR EACH ROW EXECUTE FUNCTION "payments"."stripe_event_reviews_reject_mutation"();
CREATE TRIGGER "stripe_event_reviews_no_truncate" BEFORE TRUNCATE ON "payments"."stripe_event_reviews"
  FOR EACH STATEMENT EXECUTE FUNCTION "payments"."stripe_event_reviews_reject_mutation"();

-- Grants
GRANT SELECT, INSERT ON TABLE "payments"."stripe_event_reviews" TO "mondapac_app";
