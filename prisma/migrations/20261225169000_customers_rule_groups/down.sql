-- Reverses 20261225169000_customers_rule_groups. Accepted loss: the rule-based groups and their earlier rules (a promotion
-- that names one matches nobody afterwards, as for any unknown group) and the two fact tables; the
-- areas of past deliveries cannot be worked out again.
SET lock_timeout = '5s';

DROP TABLE "customers"."customer_order_marks";
DROP TABLE "customers"."customer_recent_orders";
DROP TABLE "customers"."customer_group_rules";

-- This version adds nobody to a rule group by hand, but an older API node takes every group for a
-- manual one: such rows (they never counted) go first, or the members' foreign key refuses.
DELETE FROM "customers"."customer_group_members" m USING "customers"."customer_groups" g
  WHERE g."market_id" = m."market_id" AND g."id" = m."group_id" AND g."kind" = 'rule';
DELETE FROM "customers"."customer_groups" WHERE "kind" = 'rule';
ALTER TABLE "customers"."customer_groups"
  DROP CONSTRAINT "customer_groups_rule_check",
  DROP CONSTRAINT "customer_groups_kind_check",
  ADD CONSTRAINT "customer_groups_kind_check" CHECK ("kind" IN ('manual'));
REVOKE UPDATE ("rule") ON TABLE "customers"."customer_groups" FROM "mondapac_app";
ALTER TABLE "customers"."customer_groups" DROP COLUMN "rule";
