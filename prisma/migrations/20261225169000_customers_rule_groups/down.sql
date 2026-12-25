-- Reverses 20261225169000_customers_rule_groups. Accepted loss: the rule-based groups (a promotion
-- that names one matches nobody afterwards, as for any unknown group) and the two fact tables; the
-- areas of past deliveries cannot be worked out again.
SET lock_timeout = '5s';

DROP TABLE "customers"."customer_order_marks";
DROP TABLE "customers"."customer_recent_orders";

-- A rule group has no member rows; the members' foreign key would refuse otherwise.
DELETE FROM "customers"."customer_groups" WHERE "kind" = 'rule';
ALTER TABLE "customers"."customer_groups"
  DROP CONSTRAINT "customer_groups_rule_check",
  DROP CONSTRAINT "customer_groups_kind_check",
  ADD CONSTRAINT "customer_groups_kind_check" CHECK ("kind" IN ('manual'));
REVOKE UPDATE ("rule") ON TABLE "customers"."customer_groups" FROM "mondapac_app";
ALTER TABLE "customers"."customer_groups" DROP COLUMN "rule";
