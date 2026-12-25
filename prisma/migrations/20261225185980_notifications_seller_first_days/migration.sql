-- Seller sign-up PR 3.4 (mails after approval): one row per approved seller, written when `identity`
-- reports the approval. The "first product is live" mail is taken for one event, the reminder "no
-- product yet" once. Ids and instants only: no address, no product. Retention one year after the
-- approval (the job deletes older rows). Sellers approved before this migration get no row.

-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "notifications"."seller_first_days" (
    "market_id" VARCHAR(8) NOT NULL,
    "seller_id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "approved_at" TIMESTAMPTZ(6) NOT NULL,
    "first_live_event_id" UUID,
    "first_live_taken_at" TIMESTAMPTZ(6),
    "reminder_taken_at" TIMESTAMPTZ(6),

    CONSTRAINT "seller_first_days_pkey" PRIMARY KEY ("market_id","seller_id")
);

-- CreateIndex: the job's read by approval instant, and the retention purge.
CREATE INDEX "seller_first_days_market_id_approved_at_seller_id_idx" ON "notifications"."seller_first_days"("market_id", "approved_at", "seller_id");

-- Hand-written: scope and value checks.
ALTER TABLE "notifications"."seller_first_days"
  ADD CONSTRAINT "seller_first_days_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "seller_first_days_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "seller_first_days_first_live_check" CHECK (("first_live_event_id" IS NULL) = ("first_live_taken_at" IS NULL));

-- Grants. Inserted once; only what was taken is ever updated; deleted by retention.
GRANT SELECT, INSERT, DELETE ON TABLE "notifications"."seller_first_days" TO "mondapac_app";
GRANT UPDATE ("first_live_event_id", "first_live_taken_at", "reminder_taken_at") ON TABLE "notifications"."seller_first_days" TO "mondapac_app";
