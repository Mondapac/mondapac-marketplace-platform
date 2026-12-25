-- Marketing plan PR 5.2: rule-based customer groups. A group is manual (as before) or has a rule; its
-- members are worked out at each read from the customers read models, which gain two tables. Both are
-- new and empty: the nightly customers reconcile fills them (areas only from orders paid within
-- about a day before it, shipping keeps no older quote).

-- Safety (docs/design/data): a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- AlterTable (nullable, no rewrite)
ALTER TABLE "customers"."customer_groups" ADD COLUMN "rule" JSONB;

-- CreateTable
CREATE TABLE "customers"."customer_recent_orders" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "account_id" UUID NOT NULL,
    "rank" SMALLINT NOT NULL,
    "ordered_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "customer_recent_orders_pkey" PRIMARY KEY ("market_id","account_id","rank")
);

-- CreateTable
CREATE TABLE "customers"."customer_order_marks" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "account_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "key" VARCHAR(64) NOT NULL,
    "last_ordered_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "customer_order_marks_pkey" PRIMARY KEY ("market_id","account_id","kind","key")
);

-- CreateTable (every rule a group ever had, by the group's version: who a discount could reach then)
CREATE TABLE "customers"."customer_group_rules" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "group_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "rule" JSONB NOT NULL,
    "set_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "customer_group_rules_pkey" PRIMARY KEY ("market_id","group_id","version")
);

-- CreateIndex
CREATE INDEX "customer_recent_orders_market_id_rank_ordered_at_idx" ON "customers"."customer_recent_orders"("market_id", "rank", "ordered_at");

-- CreateIndex
CREATE INDEX "customer_order_marks_market_id_kind_key_last_ordered_at_idx" ON "customers"."customer_order_marks"("market_id", "kind", "key", "last_ordered_at");

-- AddForeignKey
ALTER TABLE "customers"."customer_recent_orders" ADD CONSTRAINT "customer_recent_orders_market_id_account_id_fkey" FOREIGN KEY ("market_id", "account_id") REFERENCES "customers"."customer_directory"("market_id", "account_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "customers"."customer_order_marks" ADD CONSTRAINT "customer_order_marks_market_id_account_id_fkey" FOREIGN KEY ("market_id", "account_id") REFERENCES "customers"."customer_directory"("market_id", "account_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "customers"."customer_group_rules" ADD CONSTRAINT "customer_group_rules_market_id_group_id_fkey" FOREIGN KEY ("market_id", "group_id") REFERENCES "customers"."customer_groups"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written: scope and value checks. customer_groups holds at most 500 rows per Market, so its
-- new checks validate at once.
ALTER TABLE "customers"."customer_groups"
  DROP CONSTRAINT "customer_groups_kind_check",
  ADD CONSTRAINT "customer_groups_kind_check" CHECK ("kind" IN ('manual', 'rule')),
  ADD CONSTRAINT "customer_groups_rule_check" CHECK (
    CASE WHEN "kind" = 'rule'
      THEN "rule" IS NOT NULL AND jsonb_typeof("rule") = 'object'
        AND octet_length("rule"::text) <= 8192
      ELSE "rule" IS NULL
    END);

ALTER TABLE "customers"."customer_group_rules"
  ADD CONSTRAINT "customer_group_rules_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "customer_group_rules_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "customer_group_rules_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "customer_group_rules_rule_check" CHECK (
    jsonb_typeof("rule") = 'object' AND octet_length("rule"::text) <= 8192);

ALTER TABLE "customers"."customer_recent_orders"
  ADD CONSTRAINT "customer_recent_orders_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "customer_recent_orders_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "customer_recent_orders_rank_check" CHECK ("rank" BETWEEN 1 AND 20);

-- Codes and ids only, so no free text can land in a mark.
ALTER TABLE "customers"."customer_order_marks"
  ADD CONSTRAINT "customer_order_marks_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "customer_order_marks_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "customer_order_marks_kind_key_check" CHECK (
    ("kind" = 'area' AND "key" ~ '^[a-z0-9][a-z0-9-]{0,63}$')
    OR ("kind" = 'category' AND "key" ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'));

-- Grants. A group's rule changes with its version; its kind never does. The sync replaces the facts
-- (delete and insert, never an update); the erasure cascades from the directory row.
GRANT UPDATE ("rule") ON TABLE "customers"."customer_groups" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "customers"."customer_group_rules" TO "mondapac_app";
GRANT SELECT, INSERT, DELETE ON TABLE "customers"."customer_recent_orders" TO "mondapac_app";
GRANT SELECT, INSERT, DELETE ON TABLE "customers"."customer_order_marks" TO "mondapac_app";
