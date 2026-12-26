-- Seller sign-up 4.2: the sign-up funnel for admins. Two new, empty tables: no backfill and no lock on
-- an existing one.
--   identity.seller_sign_up_journeys: how far a sign-up with an emailed code got. The requests it
--   comes from live about an hour. No address, name or account. Deleted after 35 days.
--   reporting.seller_sign_ups: the same sign-up with the time of each step up to the first sale. It
--   outlives the seller's file. Deleted after 14 months.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "identity"."seller_sign_up_journeys" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "request_id" UUID NOT NULL,
    "started_at" TIMESTAMPTZ(6) NOT NULL,
    "email_proven_at" TIMESTAMPTZ(6),
    "seller_id" UUID,
    "had_account" BOOLEAN NOT NULL,

    CONSTRAINT "seller_sign_up_journeys_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reporting"."seller_sign_ups" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "sign_up_id" UUID NOT NULL,
    "seller_id" UUID,
    "started_at" TIMESTAMPTZ(6) NOT NULL,
    "email_proven_at" TIMESTAMPTZ(6),
    "business_at" TIMESTAMPTZ(6),
    "store_at" TIMESTAMPTZ(6),
    "address_at" TIMESTAMPTZ(6),
    "submitted_at" TIMESTAMPTZ(6),
    "approved_at" TIMESTAMPTZ(6),
    "first_product_at" TIMESTAMPTZ(6),
    "first_sale_at" TIMESTAMPTZ(6),
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "seller_sign_ups_pkey" PRIMARY KEY ("market_id","sign_up_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "seller_sign_up_journeys_market_id_request_id_key" ON "identity"."seller_sign_up_journeys"("market_id", "request_id");

-- CreateIndex
CREATE INDEX "seller_sign_up_journeys_market_id_started_at_id_idx" ON "identity"."seller_sign_up_journeys"("market_id", "started_at", "id");

-- CreateIndex
CREATE UNIQUE INDEX "seller_sign_ups_market_id_seller_id_key" ON "reporting"."seller_sign_ups"("market_id", "seller_id");

-- CreateIndex
CREATE INDEX "seller_sign_ups_market_id_started_at_sign_up_id_idx" ON "reporting"."seller_sign_ups"("market_id", "started_at", "sign_up_id");

-- Hand-written. No CHECK on the order of the times: they come from several servers and steps can end
-- in any order, and a measurement must never refuse a sign-up.
ALTER TABLE "identity"."seller_sign_up_journeys"
  ADD CONSTRAINT "seller_sign_up_journeys_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "seller_sign_up_journeys_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "seller_sign_up_journeys_end_check" CHECK (NOT "had_account" OR "seller_id" IS NULL);

ALTER TABLE "reporting"."seller_sign_ups"
  ADD CONSTRAINT "seller_sign_ups_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "seller_sign_ups_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$');

-- Grants. When a sign-up started and what it is about are written once.
GRANT SELECT, INSERT, DELETE ON TABLE "identity"."seller_sign_up_journeys" TO "mondapac_app";
GRANT UPDATE ("request_id", "email_proven_at", "seller_id", "had_account")
  ON TABLE "identity"."seller_sign_up_journeys" TO "mondapac_app";
GRANT SELECT, INSERT, DELETE ON TABLE "reporting"."seller_sign_ups" TO "mondapac_app";
GRANT UPDATE (
  "seller_id", "email_proven_at", "business_at", "store_at", "address_at", "submitted_at",
  "approved_at", "first_product_at", "first_sale_at", "updated_at"
) ON TABLE "reporting"."seller_sign_ups" TO "mondapac_app";
