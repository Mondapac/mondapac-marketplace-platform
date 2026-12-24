-- Reverses 20261225060000_memberships_member_moves: the grants, the three tables, the new columns and
-- the end reason of an undone move, kept as 'replaced'. Pauses, the undo of bulk moves and the daily
-- counts are lost; every plan a member has stays. A paused buyer gets its plan back at the next review.
SET lock_timeout = '5s';

REVOKE ALL ON TABLE "memberships"."member_move_items" FROM "mondapac_app";
REVOKE ALL ON TABLE "memberships"."member_moves" FROM "mondapac_app";
REVOKE ALL ON TABLE "memberships"."grant_days" FROM "mondapac_app";

DROP TABLE "memberships"."member_move_items";
DROP TABLE "memberships"."member_moves";
DROP TABLE "memberships"."grant_days";

DROP INDEX "memberships"."members_market_id_plan_since_idx";
DROP INDEX "memberships"."members_market_id_until_idx";
ALTER TABLE "memberships"."members"
  DROP COLUMN "paused_at",
  DROP COLUMN "paused_by_account_id",
  DROP COLUMN "pause_reason",
  DROP COLUMN "spend_minor",
  DROP COLUMN "spend_orders",
  DROP COLUMN "spend_days";

-- An ended way in never changes (trigger), so the trigger rests while the new reason is renamed.
ALTER TABLE "memberships"."member_sources" DISABLE TRIGGER "member_sources_guard";
UPDATE "memberships"."member_sources" SET "ended_reason" = 'replaced' WHERE "ended_reason" = 'undone';
ALTER TABLE "memberships"."member_sources" ENABLE TRIGGER "member_sources_guard";
ALTER TABLE "memberships"."member_sources"
  DROP CONSTRAINT "member_sources_ended_check",
  ADD CONSTRAINT "member_sources_ended_check" CHECK (
    ("ended_at" IS NULL AND "ended_reason" IS NULL)
    OR ("ended_at" IS NOT NULL AND "ended_reason" IS NOT NULL
        AND "ended_reason" IN ('renewed', 'not-met', 'expired', 'refunded', 'replaced')));
