-- Reviews v2 phase 5b: the buyer's "your review was marked helpful N times" notice. One row per
-- review that was told about: the helpful count the buyer was last told and when, so the daily job
-- tells a buyer again only when the count grew and at most once a week per review. Ids, a count and
-- an instant only: no account, no text (the author comes from reviews on every run).

-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "notifications"."review_helpful_notices" (
    "market_id" VARCHAR(8) NOT NULL,
    "review_id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "notified_count" INTEGER NOT NULL,
    "notified_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "review_helpful_notices_pkey" PRIMARY KEY ("market_id","review_id")
);

-- Hand-written: scope and value checks.
ALTER TABLE "notifications"."review_helpful_notices"
  ADD CONSTRAINT "review_helpful_notices_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "review_helpful_notices_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "review_helpful_notices_count_check" CHECK ("notified_count" >= 1);

-- Grants. Inserted on the first notice of a review; only the count and its instant change later.
GRANT SELECT, INSERT ON TABLE "notifications"."review_helpful_notices" TO "mondapac_app";
GRANT UPDATE ("notified_count", "notified_at") ON TABLE "notifications"."review_helpful_notices" TO "mondapac_app";
