-- Reverses 20261225186510_memberships_points_months. Months that were taken with points stay to their
-- end as a pass, which the release before knows and treats the same; the redemption that paid for them
-- and their own number of free deliveries are lost. Stop the points program first: a redemption asked
-- for again after this is refused, so its points go back while the buyer keeps the months.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- In the order in which the code writes them (the member first), so that a running write is waited for.
-- Only an admin's undo of a move reads the ways in first: if the two meet, one rolls back and is repeated.
LOCK TABLE "memberships"."members", "memberships"."member_sources", "memberships"."member_changes"
  IN ACCESS EXCLUSIVE MODE;

ALTER TABLE "memberships"."member_sources"
  DROP CONSTRAINT "member_sources_points_check",
  DROP CONSTRAINT "member_sources_kind_check";
ALTER TABLE "memberships"."members" DROP CONSTRAINT "members_plan_check";
ALTER TABLE "memberships"."member_changes" DROP CONSTRAINT "member_changes_source_kind_check";

-- An ended way in and the history never change (triggers), so the triggers rest while the kind is renamed.
ALTER TABLE "memberships"."member_sources" DISABLE TRIGGER "member_sources_guard";
UPDATE "memberships"."member_sources" SET "kind" = 'pass' WHERE "kind" = 'points';
ALTER TABLE "memberships"."member_sources" ENABLE TRIGGER "member_sources_guard";
UPDATE "memberships"."members" SET "source_kind" = 'pass' WHERE "source_kind" = 'points';
ALTER TABLE "memberships"."member_changes" DISABLE TRIGGER "member_changes_guard";
UPDATE "memberships"."member_changes" SET "source_kind" = 'pass' WHERE "source_kind" = 'points';
ALTER TABLE "memberships"."member_changes" ENABLE TRIGGER "member_changes_guard";

ALTER TABLE "memberships"."member_sources"
  ADD CONSTRAINT "member_sources_kind_check" CHECK ("kind" IN ('orders', 'pass', 'admin', 'invite'));
ALTER TABLE "memberships"."members"
  ADD CONSTRAINT "members_plan_check" CHECK (
    ("plan_id" IS NULL AND "source_kind" IS NULL AND "plan_since" IS NULL AND "until" IS NULL)
    OR ("plan_id" IS NOT NULL AND "plan_since" IS NOT NULL AND "source_kind" IS NOT NULL
        AND "source_kind" IN ('orders', 'pass', 'admin', 'invite', 'default')));
ALTER TABLE "memberships"."member_changes"
  ADD CONSTRAINT "member_changes_source_kind_check" CHECK (
    ("to_plan_id" IS NULL AND "source_kind" IS NULL)
    OR ("to_plan_id" IS NOT NULL AND "source_kind" IS NOT NULL
        AND "source_kind" IN ('orders', 'pass', 'admin', 'invite', 'default')));

DROP INDEX "memberships"."member_sources_market_id_redemption_id_key";
ALTER TABLE "memberships"."member_sources"
  DROP COLUMN "redemption_id",
  DROP COLUMN "free_deliveries_per_month";
