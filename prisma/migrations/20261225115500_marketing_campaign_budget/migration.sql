-- The budget of a marketing campaign (marketing plan PR 4.1, part 2; docs/modules/marketing/
-- notes.md): what a running campaign spent through each of its promotions, how near its budget that
-- is, and the module's outbox for the admins' notice. The columns are added with constant defaults
-- to tables of the previous migration, so no table is rewritten.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- AlterTable
ALTER TABLE "marketing"."campaigns" ADD COLUMN     "budget_level" TEXT NOT NULL DEFAULT 'OK',
ADD COLUMN     "spent_checked_at" TIMESTAMPTZ(3),
ADD COLUMN     "spent_minor" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "spent_unlinked_minor" BIGINT NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "marketing"."campaign_promotions" ADD COLUMN     "spent_from_minor" BIGINT,
ADD COLUMN     "spent_minor" BIGINT NOT NULL DEFAULT 0;

ALTER TABLE "marketing"."campaigns"
  ADD CONSTRAINT "campaigns_budget_level_check" CHECK ("budget_level" IN ('OK', 'NEAR', 'USED_UP')),
  ADD CONSTRAINT "campaigns_spent_minor_check" CHECK ("spent_minor" >= 0),
  ADD CONSTRAINT "campaigns_spent_unlinked_minor_check" CHECK ("spent_unlinked_minor" >= 0);
ALTER TABLE "marketing"."campaign_promotions"
  ADD CONSTRAINT "campaign_promotions_spent_from_minor_check" CHECK ("spent_from_minor" >= 0),
  ADD CONSTRAINT "campaign_promotions_spent_minor_check" CHECK ("spent_minor" >= 0);

-- The check of running campaigns reads those that have not ended, or ended in the last day.
-- CreateIndex
CREATE INDEX "campaigns_market_id_status_ends_at_idx" ON "marketing"."campaigns"("market_id", "status", "ends_at");

GRANT UPDATE ("budget_level", "spent_checked_at", "spent_minor", "spent_unlinked_minor")
  ON TABLE "marketing"."campaigns" TO "mondapac_app";
GRANT UPDATE ("spent_from_minor", "spent_minor")
  ON TABLE "marketing"."campaign_promotions" TO "mondapac_app";

-- The outbox: same table, constraints and grants as every module's.
-- CreateTable
CREATE TABLE "marketing"."outbox" (
    "event_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "aggregate_type" TEXT NOT NULL,
    "aggregate_id" UUID NOT NULL,
    "aggregate_version" INTEGER NOT NULL,
    "correlation_id" TEXT NOT NULL,
    "causation_id" UUID,
    "payload" JSONB NOT NULL,
    "published_at" TIMESTAMPTZ(6),

    CONSTRAINT "outbox_pkey" PRIMARY KEY ("event_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "outbox_market_id_aggregate_id_aggregate_version_key" ON "marketing"."outbox"("market_id", "aggregate_id", "aggregate_version");

ALTER TABLE "marketing"."outbox"
  ADD CONSTRAINT "outbox_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "outbox_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "outbox_type_check" CHECK ("type" ~ '^marketing\.[a-z0-9-]+\.v[1-9][0-9]*$'),
  ADD CONSTRAINT "outbox_aggregate_type_check" CHECK ("aggregate_type" ~ '^[a-z][a-z0-9-]*$'),
  ADD CONSTRAINT "outbox_aggregate_version_check" CHECK ("aggregate_version" >= 1),
  ADD CONSTRAINT "outbox_correlation_id_check" CHECK ("correlation_id" ~ '^[A-Za-z0-9._-]{8,128}$'),
  ADD CONSTRAINT "outbox_payload_check" CHECK (jsonb_typeof("payload") = 'object');

-- The relay reads the unpublished rows of a Market in event order.
CREATE INDEX "outbox_market_id_event_id_unpublished_idx"
  ON "marketing"."outbox" ("market_id", "event_id") WHERE "published_at" IS NULL;

GRANT SELECT, INSERT, UPDATE ("published_at") ON TABLE "marketing"."outbox" TO "mondapac_app";

-- The list of urgent admin alerts is one settings value of joined notice kinds. With the campaign
-- budget notice it no longer fits 400 characters (FE-20261223-admin-alert-kinds-room).
ALTER TABLE "settings"."market_settings"
  DROP CONSTRAINT "market_settings_value_check",
  ADD CONSTRAINT "market_settings_value_check" CHECK (char_length("value") BETWEEN 1 AND 1000);

ALTER TABLE "settings"."market_setting_history"
  DROP CONSTRAINT "market_setting_history_value_check",
  DROP CONSTRAINT "market_setting_history_previous_value_check",
  ADD CONSTRAINT "market_setting_history_value_check" CHECK (char_length("value") BETWEEN 1 AND 1000),
  ADD CONSTRAINT "market_setting_history_previous_value_check" CHECK ("previous_value" IS NULL OR char_length("previous_value") BETWEEN 1 AND 1000);
