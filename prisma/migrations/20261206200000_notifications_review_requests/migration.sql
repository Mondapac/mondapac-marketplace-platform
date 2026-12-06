-- Reviews v2 phase 5, PR 2 ("How was your order?" email): the delivered seller orders whose buyer
-- may get the review request mail, one row per seller order, written when ordering reports the
-- delivery. Stage 1 (about 2 days after delivery) and stage 2 (about 7 days) are each taken by
-- setting their column before the send, so a stage goes out at most once. Ids and instants only:
-- no address, no order content. Retention 30 days after delivery (the job deletes older rows).

-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "notifications"."review_requests" (
    "market_id" VARCHAR(8) NOT NULL,
    "seller_order_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "delivered_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "first_taken_at" TIMESTAMPTZ(6),
    "second_taken_at" TIMESTAMPTZ(6),

    CONSTRAINT "review_requests_pkey" PRIMARY KEY ("market_id","seller_order_id")
);

-- CreateIndex: the job's reads by delivery instant, and the retention purge.
CREATE INDEX "review_requests_market_id_delivered_at_seller_order_id_idx" ON "notifications"."review_requests"("market_id", "delivered_at", "seller_order_id");

-- Hand-written: scope and value checks.
ALTER TABLE "notifications"."review_requests"
  ADD CONSTRAINT "review_requests_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "review_requests_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$');

-- Grants. Inserted once; only the two taken instants are ever updated; deleted by retention.
GRANT SELECT, INSERT, DELETE ON TABLE "notifications"."review_requests" TO "mondapac_app";
GRANT UPDATE ("first_taken_at", "second_taken_at") ON TABLE "notifications"."review_requests" TO "mondapac_app";
