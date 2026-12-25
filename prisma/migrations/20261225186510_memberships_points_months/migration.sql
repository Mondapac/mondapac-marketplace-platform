-- Months of a plan taken with points (marketing plan section 10, rule R18; PR 6.3 C): a kind of way in
-- of its own, with the redemption that paid for it and its own number of free deliveries a month. Two
-- new columns without a default; the three CHECKs of the kind are replaced, which reads each table
-- once. The tables hold the sellers' plans only while the buyer club is off, so that takes a moment.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- In the order in which the code writes them (the member first), so that a running write is waited for.
-- Only an admin's undo of a move reads the ways in first: if the two meet, one rolls back and is repeated.
LOCK TABLE "memberships"."members", "memberships"."member_sources", "memberships"."member_changes"
  IN ACCESS EXCLUSIVE MODE;

-- AlterTable
ALTER TABLE "memberships"."member_sources" ADD COLUMN     "free_deliveries_per_month" SMALLINT,
ADD COLUMN     "redemption_id" UUID;

-- CreateIndex
CREATE UNIQUE INDEX "member_sources_market_id_redemption_id_key" ON "memberships"."member_sources"("market_id", "redemption_id");

-- Hand-written: the new kind, and what belongs to it.
ALTER TABLE "memberships"."member_sources"
  DROP CONSTRAINT "member_sources_kind_check",
  ADD CONSTRAINT "member_sources_kind_check" CHECK ("kind" IN ('orders', 'pass', 'points', 'admin', 'invite')),
  -- Months that were paid for hold the version they were paid for, and end.
  ADD CONSTRAINT "member_sources_points_check" CHECK (
    ("kind" = 'points' AND "redemption_id" IS NOT NULL AND "ends_at" IS NOT NULL
      AND "plan_version_id" IS NOT NULL
      AND ("free_deliveries_per_month" IS NULL OR "free_deliveries_per_month" BETWEEN 0 AND 100))
    OR ("kind" <> 'points' AND "redemption_id" IS NULL AND "free_deliveries_per_month" IS NULL));

ALTER TABLE "memberships"."members"
  DROP CONSTRAINT "members_plan_check",
  ADD CONSTRAINT "members_plan_check" CHECK (
    ("plan_id" IS NULL AND "source_kind" IS NULL AND "plan_since" IS NULL AND "until" IS NULL)
    OR ("plan_id" IS NOT NULL AND "plan_since" IS NOT NULL AND "source_kind" IS NOT NULL
        AND "source_kind" IN ('orders', 'pass', 'points', 'admin', 'invite', 'default')));

ALTER TABLE "memberships"."member_changes"
  DROP CONSTRAINT "member_changes_source_kind_check",
  ADD CONSTRAINT "member_changes_source_kind_check" CHECK (
    ("to_plan_id" IS NULL AND "source_kind" IS NULL)
    OR ("to_plan_id" IS NOT NULL AND "source_kind" IS NOT NULL
        AND "source_kind" IN ('orders', 'pass', 'points', 'admin', 'invite', 'default')));
