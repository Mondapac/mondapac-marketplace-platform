-- The Members list and its actions (membership plan v5.2 section 14, build PR 1.2): a pause and the
-- recent spend on a member's row, bulk moves that can be undone at once, and how many members an admin
-- gave a plan on a day. New columns without a default and new empty tables; `members` holds at most the
-- sellers on a plan today, so its two indexes and its checks are built in a moment.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- AlterTable
ALTER TABLE "memberships"."members" ADD COLUMN     "pause_reason" TEXT,
ADD COLUMN     "paused_at" TIMESTAMPTZ(6),
ADD COLUMN     "paused_by_account_id" UUID,
ADD COLUMN     "spend_days" SMALLINT,
ADD COLUMN     "spend_minor" BIGINT,
ADD COLUMN     "spend_orders" INTEGER;

-- CreateTable
CREATE TABLE "memberships"."grant_days" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "admin_account_id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "members" INTEGER NOT NULL,

    CONSTRAINT "grant_days_pkey" PRIMARY KEY ("market_id","admin_account_id","day")
);

-- CreateTable
CREATE TABLE "memberships"."member_moves" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "program_id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "ends_at" TIMESTAMPTZ(6) NOT NULL,
    "reason" TEXT NOT NULL,
    "members" INTEGER NOT NULL,
    "moved_at" TIMESTAMPTZ(6) NOT NULL,
    "moved_by_account_id" UUID NOT NULL,
    "system_request_id" UUID,
    "undone_at" TIMESTAMPTZ(6),
    "undone_by_account_id" UUID,

    CONSTRAINT "member_moves_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "memberships"."member_move_items" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "move_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "source_id" UUID NOT NULL,
    "replaced_source_id" UUID,

    CONSTRAINT "member_move_items_pkey" PRIMARY KEY ("market_id","move_id","member_id")
);

-- CreateIndex
CREATE INDEX "member_moves_market_id_moved_at_idx" ON "memberships"."member_moves"("market_id", "moved_at");

-- CreateIndex
CREATE UNIQUE INDEX "member_moves_market_id_id_key" ON "memberships"."member_moves"("market_id", "id");

-- CreateIndex
CREATE INDEX "member_move_items_market_id_member_id_idx" ON "memberships"."member_move_items"("market_id", "member_id");

-- CreateIndex
CREATE INDEX "members_market_id_plan_since_idx" ON "memberships"."members"("market_id", "plan_since");

-- CreateIndex
CREATE INDEX "members_market_id_until_idx" ON "memberships"."members"("market_id", "until");

-- AddForeignKey
ALTER TABLE "memberships"."member_moves" ADD CONSTRAINT "member_moves_market_id_program_id_fkey" FOREIGN KEY ("market_id", "program_id") REFERENCES "memberships"."programs"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "memberships"."member_moves" ADD CONSTRAINT "member_moves_market_id_plan_id_fkey" FOREIGN KEY ("market_id", "plan_id") REFERENCES "memberships"."plans"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "memberships"."member_move_items" ADD CONSTRAINT "member_move_items_market_id_move_id_fkey" FOREIGN KEY ("market_id", "move_id") REFERENCES "memberships"."member_moves"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- Hand-written: scope and value checks.
ALTER TABLE "memberships"."members"
  ADD CONSTRAINT "members_pause_check" CHECK (
    ("paused_at" IS NULL AND "paused_by_account_id" IS NULL AND "pause_reason" IS NULL)
    OR ("paused_at" IS NOT NULL AND "paused_by_account_id" IS NOT NULL AND "pause_reason" IS NOT NULL
        AND "plan_id" IS NULL
        AND char_length("pause_reason") BETWEEN 1 AND 500 AND "pause_reason" = btrim("pause_reason"))),
  ADD CONSTRAINT "members_spend_check" CHECK (
    ("spend_minor" IS NULL AND "spend_orders" IS NULL AND "spend_days" IS NULL)
    OR ("spend_minor" IS NOT NULL AND "spend_orders" IS NOT NULL AND "spend_days" IS NOT NULL
        AND "spend_minor" >= 0 AND "spend_orders" >= 0 AND "spend_days" >= 1));

-- An undone bulk move ends its grants.
ALTER TABLE "memberships"."member_sources"
  DROP CONSTRAINT "member_sources_ended_check",
  ADD CONSTRAINT "member_sources_ended_check" CHECK (
    ("ended_at" IS NULL AND "ended_reason" IS NULL)
    OR ("ended_at" IS NOT NULL AND "ended_reason" IS NOT NULL
        AND "ended_reason" IN ('renewed', 'not-met', 'expired', 'refunded', 'replaced', 'undone')));

ALTER TABLE "memberships"."grant_days"
  ADD CONSTRAINT "grant_days_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "grant_days_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "grant_days_members_check" CHECK ("members" >= 0);

ALTER TABLE "memberships"."member_moves"
  ADD CONSTRAINT "member_moves_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "member_moves_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "member_moves_period_check" CHECK ("ends_at" > "moved_at"),
  ADD CONSTRAINT "member_moves_reason_check" CHECK (char_length("reason") BETWEEN 1 AND 500 AND "reason" = btrim("reason")),
  ADD CONSTRAINT "member_moves_members_check" CHECK ("members" >= 1),
  ADD CONSTRAINT "member_moves_undone_check" CHECK (("undone_at" IS NULL) = ("undone_by_account_id" IS NULL));

ALTER TABLE "memberships"."member_move_items"
  ADD CONSTRAINT "member_move_items_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "member_move_items_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$');

-- Grants. Of a move only its undo is written, of a day only its count; an item goes with the buyer's
-- account.
GRANT UPDATE ("paused_at", "paused_by_account_id", "pause_reason", "spend_minor", "spend_orders",
    "spend_days")
  ON TABLE "memberships"."members" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("members") ON TABLE "memberships"."grant_days" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("undone_at", "undone_by_account_id")
  ON TABLE "memberships"."member_moves" TO "mondapac_app";
GRANT SELECT, INSERT, DELETE ON TABLE "memberships"."member_move_items" TO "mondapac_app";
