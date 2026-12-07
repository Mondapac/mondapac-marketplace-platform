-- Seller assistant build phase 0, PR 1 (seller assistant design sections 10, 12 and 13): the
-- Market's seller assistant settings (insert-only versions), the seller teams' monthly message
-- counts and daily spend, and a seller's conversations in the existing conversation tables.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "assistant"."seller_settings" (
    "market_id" VARCHAR(8) NOT NULL,
    "version" INTEGER NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "user_messages_per_10_minutes" SMALLINT NOT NULL,
    "seller_files_per_hour" SMALLINT NOT NULL,
    "live_change_sets_per_seller" SMALLINT NOT NULL,
    "max_rows_per_file" SMALLINT NOT NULL,
    "features" VARCHAR(16)[],
    "retention" VARCHAR(16) NOT NULL,
    "off_reason" VARCHAR(500),
    "changed_at" TIMESTAMPTZ(6) NOT NULL,
    "changed_by" UUID NOT NULL,

    CONSTRAINT "seller_settings_pkey" PRIMARY KEY ("market_id","version")
);

-- CreateTable
CREATE TABLE "assistant"."seller_usage_months" (
    "market_id" VARCHAR(8) NOT NULL,
    "seller_id" UUID NOT NULL,
    "month" DATE NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "messages" INTEGER NOT NULL,

    CONSTRAINT "seller_usage_months_pkey" PRIMARY KEY ("market_id","seller_id","month")
);

-- CreateTable
CREATE TABLE "assistant"."seller_spend_days" (
    "market_id" VARCHAR(8) NOT NULL,
    "seller_id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "spend_micro_usd" BIGINT NOT NULL,

    CONSTRAINT "seller_spend_days_pkey" PRIMARY KEY ("market_id","seller_id","day")
);

-- AlterTable: a seller conversation names its seller (NULL for every buyer conversation). A plain
-- nullable column without a default: no table rewrite.
ALTER TABLE "assistant"."conversations" ADD COLUMN "seller_id" UUID;

-- Hand-written: scope and value checks.
ALTER TABLE "assistant"."seller_settings"
  ALTER COLUMN "features" SET NOT NULL,
  ADD CONSTRAINT "seller_settings_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "seller_settings_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "seller_settings_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "seller_settings_limits_check" CHECK (
    "user_messages_per_10_minutes" BETWEEN 1 AND 100
    AND "seller_files_per_hour" BETWEEN 1 AND 100
    AND "live_change_sets_per_seller" BETWEEN 1 AND 100
    AND "max_rows_per_file" BETWEEN 1 AND 2000),
  ADD CONSTRAINT "seller_settings_features_check" CHECK (
    "features" <@ ARRAY['price-list', 'bulk-edit', 'today', 'photo-pdf']::VARCHAR(16)[]
    AND array_position("features", NULL) IS NULL),
  ADD CONSTRAINT "seller_settings_retention_check" CHECK ("retention" IN ('none', '30-days')),
  -- A reason only on a row that is off, and then 1 to 500 characters, trimmed.
  ADD CONSTRAINT "seller_settings_off_reason_check" CHECK (
    "off_reason" IS NULL
    OR ("enabled" = false AND char_length("off_reason") BETWEEN 1 AND 500
        AND "off_reason" = btrim("off_reason")));

ALTER TABLE "assistant"."seller_usage_months"
  ADD CONSTRAINT "seller_usage_months_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "seller_usage_months_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "seller_usage_months_month_check" CHECK (extract(day FROM "month") = 1),
  ADD CONSTRAINT "seller_usage_months_messages_check" CHECK ("messages" BETWEEN 0 AND 100000);

ALTER TABLE "assistant"."seller_spend_days"
  ADD CONSTRAINT "seller_spend_days_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "seller_spend_days_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "seller_spend_days_spend_check" CHECK ("spend_micro_usd" >= 0);

-- A seller conversation is a seller user's (an account), never a guest's, and keeps text 30 days
-- at most. NOT VALID then VALIDATE: no buyer row has a seller, so the check holds; the validation
-- takes only a SHARE UPDATE EXCLUSIVE lock.
ALTER TABLE "assistant"."conversations"
  ADD CONSTRAINT "conversations_seller_check" CHECK (
    "seller_id" IS NULL OR ("account_id" IS NOT NULL AND "retention_days" IN (0, 30))) NOT VALID;
ALTER TABLE "assistant"."conversations" VALIDATE CONSTRAINT "conversations_seller_check";

-- A seller conversation's messages: the seller's (seller) and the assistant's (seller-assistant).
-- Distinct from buyer and assistant, so the buyer insights, feedback and transcripts never read
-- them. The new list only adds values.
ALTER TABLE "assistant"."messages"
  DROP CONSTRAINT "messages_role_check",
  ADD CONSTRAINT "messages_role_check"
    CHECK ("role" IN ('buyer', 'assistant', 'seller', 'seller-assistant')) NOT VALID;
ALTER TABLE "assistant"."messages" VALIDATE CONSTRAINT "messages_role_check";

-- Grants. Settings: insert-only versions (audit evidence, never UPDATE or DELETE). Usage and spend:
-- counted up and read, never deleted (no personal data: a seller id, a month or day, a count).
GRANT SELECT, INSERT ON TABLE "assistant"."seller_settings" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("messages") ON TABLE "assistant"."seller_usage_months" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("spend_micro_usd") ON TABLE "assistant"."seller_spend_days" TO "mondapac_app";
