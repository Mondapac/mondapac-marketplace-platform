-- The occasions admins add or change (marketing, docs/modules/marketing/notes.md "Occasions"). A row
-- with the key of a template of Market config stands in place of it; no row means the template is
-- used as it is. One new empty table: no existing table is read, locked or changed.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "marketing"."occasions" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "occasion_key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "usually" TEXT NOT NULL,
    "categories" TEXT[] NOT NULL,
    "lead_weeks" SMALLINT NOT NULL,
    "over_by" TEXT,
    "suggested_text" TEXT NOT NULL,
    "shown" BOOLEAN NOT NULL,
    "removed_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL,
    "created_by_account_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "occasions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "occasions_market_id_occasion_key_key" ON "marketing"."occasions"("market_id", "occasion_key");

-- Hand-written: scope and shape checks.
ALTER TABLE "marketing"."occasions"
  ADD CONSTRAINT "occasions_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "occasions_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "occasions_occasion_key_check" CHECK ("occasion_key" ~ '^[a-z][a-z0-9-]{0,39}$'),
  ADD CONSTRAINT "occasions_name_check" CHECK (char_length("name") BETWEEN 1 AND 60),
  ADD CONSTRAINT "occasions_usually_check" CHECK (char_length("usually") BETWEEN 1 AND 120),
  ADD CONSTRAINT "occasions_categories_check" CHECK (cardinality("categories") <= 12 AND array_position("categories", NULL) IS NULL),
  ADD CONSTRAINT "occasions_lead_weeks_check" CHECK ("lead_weeks" BETWEEN 0 AND 26),
  ADD CONSTRAINT "occasions_over_by_check" CHECK ("over_by" ~ '^(0[1-9]|1[0-2])-(0[1-9]|1[0-9]|2[0-8])$'),
  ADD CONSTRAINT "occasions_suggested_text_check" CHECK (char_length("suggested_text") <= 200),
  ADD CONSTRAINT "occasions_version_check" CHECK ("version" >= 1);

-- Grants: a removed occasion keeps its row (`removed_at`), so no DELETE; its key, Market and creator
-- never change.
GRANT SELECT, INSERT,
  UPDATE ("name", "usually", "categories", "lead_weeks", "over_by", "suggested_text", "shown",
          "removed_at", "version", "updated_at")
  ON TABLE "marketing"."occasions" TO "mondapac_app";
