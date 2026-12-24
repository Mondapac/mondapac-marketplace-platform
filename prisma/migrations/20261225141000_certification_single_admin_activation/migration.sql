-- One admin may create or reactivate a certificate type (certificates PR 0.1, owner decision 24 Dec
-- 2026). Expand only. The Market's rule is a new table with no row, which means "a second admin is
-- needed", so nothing changes until an admin turns it off. `decision_mode` has a constant default
-- (no rewrite of the table): the rows that exist were all decided by a second admin, or wait, and a
-- release that still runs the old code keeps writing `second-admin`. The CHECKs read the table
-- once; it holds a few rows per Market.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- AlterTable
ALTER TABLE "certification"."relaxation_proposals" ADD COLUMN     "decision_mode" TEXT NOT NULL DEFAULT 'second-admin',
ADD COLUMN     "decision_reason_ciphertext" TEXT;

-- CreateTable
CREATE TABLE "certification"."type_approval_rules" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "second_admin_required" BOOLEAN NOT NULL,
    "version" INTEGER NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by_account_id" UUID NOT NULL,

    CONSTRAINT "type_approval_rules_pkey" PRIMARY KEY ("market_id")
);

-- Hand-written from here on.

-- The proposer may be the decider only in a `single-admin` decision (H1), and that is only an
-- approval of a new type or of a type's reactivation, by its proposer, with a reason. Every other
-- subject keeps the rule of 20261008201949.
ALTER TABLE "certification"."relaxation_proposals"
  DROP CONSTRAINT "relaxation_proposals_second_admin_check",
  ADD CONSTRAINT "relaxation_proposals_second_admin_check" CHECK (
    "decided_by_account_id" IS NULL
    OR "decided_by_account_id" <> "proposer_account_id"
    OR "decision_mode" = 'single-admin'),
  ADD CONSTRAINT "relaxation_proposals_decision_mode_check" CHECK (
    "decision_mode" IN ('second-admin', 'single-admin')),
  ADD CONSTRAINT "relaxation_proposals_single_admin_check" CHECK (
    "decision_mode" <> 'single-admin'
    OR ("state" = 'approved'
        AND "subject_kind" IN ('type-creation', 'type-reactivation')
        AND "decided_by_account_id" IS NOT DISTINCT FROM "proposer_account_id")),
  ADD CONSTRAINT "relaxation_proposals_decision_reason_check" CHECK (
    ("decision_mode" = 'single-admin') = ("decision_reason_ciphertext" IS NOT NULL)),
  ADD CONSTRAINT "relaxation_proposals_decision_reason_ciphertext_check" CHECK (
    "decision_reason_ciphertext" ~ '^v[1-9][0-9]*\.[A-Za-z0-9_-]+$'
    AND char_length("decision_reason_ciphertext") BETWEEN 41 AND 4096);

ALTER TABLE "certification"."type_approval_rules"
  ADD CONSTRAINT "type_approval_rules_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "type_approval_rules_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "type_approval_rules_version_check" CHECK ("version" >= 1);

GRANT UPDATE ("decision_mode", "decision_reason_ciphertext") ON TABLE "certification"."relaxation_proposals" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("second_admin_required", "version", "updated_at", "updated_by_account_id") ON TABLE "certification"."type_approval_rules" TO "mondapac_app";
