-- Drops the proposals of the law and tax rules. Loses who proposed a change; what was approved stays in
-- law_rule_versions and law_rule_holds, and the audit entries name the proposer.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;

DROP TABLE "settings"."law_rule_proposals";
DROP FUNCTION "settings"."guard_law_rule_proposal"();

COMMIT;
