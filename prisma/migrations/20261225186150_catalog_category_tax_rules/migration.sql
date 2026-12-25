-- Tax rules of categories (ADR-0073 decision 8; tax section PR 1.3): the tax category a new product
-- in a category starts with, its insert-only versions, and the drafts a two-step code is bound to.
-- Nothing is backfilled: a category without a row means "the seller must choose", as today. New
-- tables only. Safety: a blocked statement fails, not queues.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "catalog"."category_tax_rules" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "category_id" UUID NOT NULL,
    "choice" TEXT NOT NULL,
    "tax_category_code" TEXT,
    "version" INTEGER NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "category_tax_rules_pkey" PRIMARY KEY ("market_id","category_id")
);

-- CreateTable
CREATE TABLE "catalog"."category_tax_rule_revisions" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "category_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "choice" TEXT NOT NULL,
    "tax_category_code" TEXT,
    "reason" TEXT NOT NULL,
    "author_account_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "category_tax_rule_revisions_pkey" PRIMARY KEY ("market_id","category_id","version")
);

-- CreateTable
CREATE TABLE "catalog"."category_tax_drafts" (
    "market_id" VARCHAR(8) NOT NULL,
    "id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "category_id" UUID NOT NULL,
    "choice" TEXT,
    "tax_category_code" TEXT,
    "reason" TEXT,
    "parent_id" UUID,
    "tree_version" INTEGER NOT NULL,
    "account_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "category_tax_drafts_pkey" PRIMARY KEY ("market_id","id")
);

-- CreateIndex
CREATE INDEX "category_tax_drafts_market_id_created_at_idx" ON "catalog"."category_tax_drafts"("market_id", "created_at");

-- AddForeignKey
ALTER TABLE "catalog"."category_tax_rules" ADD CONSTRAINT "category_tax_rules_market_id_category_id_fkey" FOREIGN KEY ("market_id", "category_id") REFERENCES "catalog"."platform_categories"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "catalog"."category_tax_rule_revisions" ADD CONSTRAINT "category_tax_rule_revisions_market_id_category_id_fkey" FOREIGN KEY ("market_id", "category_id") REFERENCES "catalog"."category_tax_rules"("market_id", "category_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "catalog"."category_tax_drafts" ADD CONSTRAINT "category_tax_drafts_market_id_category_id_fkey" FOREIGN KEY ("market_id", "category_id") REFERENCES "catalog"."platform_categories"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "catalog"."category_tax_drafts" ADD CONSTRAINT "category_tax_drafts_market_id_parent_id_fkey" FOREIGN KEY ("market_id", "parent_id") REFERENCES "catalog"."platform_categories"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- Hand-written: CHECKs. The code is there exactly with `tax-category`; the application checks it
-- against the Market's list.
ALTER TABLE "catalog"."category_tax_rules"
  ADD CONSTRAINT "category_tax_rules_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "category_tax_rules_choice_check" CHECK ("choice" IN ('tax-category', 'seller-chooses', 'parent')),
  ADD CONSTRAINT "category_tax_rules_code_with_choice_check" CHECK (("choice" = 'tax-category') = ("tax_category_code" IS NOT NULL)),
  ADD CONSTRAINT "category_tax_rules_tax_category_check" CHECK ("tax_category_code" ~ '^[a-z][a-z0-9_-]{0,63}$'),
  ADD CONSTRAINT "category_tax_rules_version_check" CHECK ("version" >= 1);

ALTER TABLE "catalog"."category_tax_rule_revisions"
  ADD CONSTRAINT "category_tax_rule_revisions_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "category_tax_rule_revisions_choice_check" CHECK ("choice" IN ('tax-category', 'seller-chooses', 'parent')),
  ADD CONSTRAINT "category_tax_rule_revisions_code_with_choice_check" CHECK (("choice" = 'tax-category') = ("tax_category_code" IS NOT NULL)),
  ADD CONSTRAINT "category_tax_rule_revisions_tax_category_check" CHECK ("tax_category_code" ~ '^[a-z][a-z0-9_-]{0,63}$'),
  ADD CONSTRAINT "category_tax_rule_revisions_reason_check" CHECK (char_length("reason") BETWEEN 10 AND 500),
  ADD CONSTRAINT "category_tax_rule_revisions_version_check" CHECK ("version" >= 1);

-- A `rule` draft holds a choice and a reason and no parent; a `move` draft holds the new parent
-- (null: a department) and nothing of a rule.
ALTER TABLE "catalog"."category_tax_drafts"
  ADD CONSTRAINT "category_tax_drafts_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "category_tax_drafts_kind_check" CHECK (
    ("kind" = 'rule' AND "choice" IS NOT NULL AND "reason" IS NOT NULL AND "parent_id" IS NULL)
    OR ("kind" = 'move' AND "choice" IS NULL AND "tax_category_code" IS NULL AND "reason" IS NULL)
  ),
  ADD CONSTRAINT "category_tax_drafts_choice_check" CHECK ("choice" IN ('tax-category', 'seller-chooses', 'parent')),
  ADD CONSTRAINT "category_tax_drafts_code_with_choice_check" CHECK (("choice" = 'tax-category') = ("tax_category_code" IS NOT NULL)),
  ADD CONSTRAINT "category_tax_drafts_tax_category_check" CHECK ("tax_category_code" ~ '^[a-z][a-z0-9_-]{0,63}$'),
  ADD CONSTRAINT "category_tax_drafts_reason_check" CHECK (char_length("reason") BETWEEN 10 AND 500),
  ADD CONSTRAINT "category_tax_drafts_tree_version_check" CHECK ("tree_version" >= 1);

-- The history is insert-only for every role, the owner of the tables too (as the other revisions).
CREATE TRIGGER "category_tax_rule_revisions_no_update_delete" BEFORE UPDATE OR DELETE
  ON "catalog"."category_tax_rule_revisions"
  FOR EACH ROW EXECUTE FUNCTION "catalog"."reject_mutation"();
CREATE TRIGGER "category_tax_rule_revisions_no_truncate" BEFORE TRUNCATE
  ON "catalog"."category_tax_rule_revisions"
  FOR EACH STATEMENT EXECUTE FUNCTION "catalog"."reject_mutation"();

-- Grants (database-designer). A rule changes only in its choice, code, version and who and when,
-- and is never deleted; its versions are insert-only; a draft is written once and deleted.
GRANT SELECT, INSERT, UPDATE ("choice", "tax_category_code", "version", "updated_by", "updated_at")
  ON TABLE "catalog"."category_tax_rules" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "catalog"."category_tax_rule_revisions" TO "mondapac_app";
GRANT SELECT, INSERT, DELETE ON TABLE "catalog"."category_tax_drafts" TO "mondapac_app";
