-- Marketing PR 6.2, part 2 (R20): which buyer was mailed about which change of the points program. One
-- row per buyer and version: an attempt is taken before the send and `sent_at` closes the row after
-- it. Ids, a count and instants only: no address, no content. Deleted 500 days after it was made.

-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "notifications"."points_change_notices" (
    "market_id" VARCHAR(8) NOT NULL,
    "program_version" INTEGER NOT NULL,
    "account_id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "attempts" SMALLINT NOT NULL,
    "next_try_at" TIMESTAMPTZ(6) NOT NULL,
    "sent_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "points_change_notices_pkey" PRIMARY KEY ("market_id","program_version","account_id")
);

-- CreateIndex: the retention purge.
CREATE INDEX "points_change_notices_market_id_created_at_idx" ON "notifications"."points_change_notices"("market_id", "created_at");

-- Hand-written: scope and value checks.
ALTER TABLE "notifications"."points_change_notices"
  ADD CONSTRAINT "points_change_notices_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "points_change_notices_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "points_change_notices_program_version_check" CHECK ("program_version" > 0),
  ADD CONSTRAINT "points_change_notices_attempts_check" CHECK ("attempts" > 0);

-- Grants. Inserted at the first attempt; the attempts and the sent instant are updated; deleted by
-- retention.
GRANT SELECT, INSERT, DELETE ON TABLE "notifications"."points_change_notices" TO "mondapac_app";
GRANT UPDATE ("attempts", "next_try_at", "sent_at") ON TABLE "notifications"."points_change_notices" TO "mondapac_app";
