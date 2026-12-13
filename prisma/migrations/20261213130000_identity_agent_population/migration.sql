-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Agents hub phase 1, A1 (ADR-0045 decisions 2, 3 and 5; docs/design/data/agents.md section 4):
-- a fourth population, `agent`, in identity.
--
-- 1. The population CHECKs of accounts, sessions and sign-in records gain `agent`.
-- 2. Invitations gain the kind `agent`, the only kind with no role and no seller.
-- 3. A new table, agent_access, holds an agent's access state (modelled on seller_access).
--
-- Each changed CHECK is dropped and added again NOT VALID, so this migration scans no table and
-- holds its locks only for the catalogue change; 20261213130100 validates them in a transaction of
-- its own (VALIDATE CONSTRAINT takes SHARE UPDATE EXCLUSIVE, so writes go on meanwhile). A NOT
-- VALID CHECK is still enforced on every new or updated row. The audit actor type stays USER.

ALTER TABLE "identity"."accounts"
  DROP CONSTRAINT "accounts_population_check",
  ADD CONSTRAINT "accounts_population_check"
    CHECK ("population" IN ('customer', 'seller', 'admin', 'agent')) NOT VALID;

ALTER TABLE "identity"."sessions"
  DROP CONSTRAINT "sessions_population_check",
  ADD CONSTRAINT "sessions_population_check"
    CHECK ("population" IN ('customer', 'seller', 'admin', 'agent')) NOT VALID;

ALTER TABLE "identity"."sign_in_records"
  DROP CONSTRAINT "sign_in_records_population_check",
  ADD CONSTRAINT "sign_in_records_population_check"
    CHECK ("population" IN ('customer', 'seller', 'admin', 'agent')) NOT VALID;

-- An agent invitation names no role (an agent holds no permission key, ADR-0045 decision 6) and
-- no seller. role_id loses NOT NULL; the new CHECK keeps every other kind's role required.
ALTER TABLE "identity"."invitations"
  DROP CONSTRAINT "invitations_kind_check",
  DROP CONSTRAINT "invitations_seller_id_check",
  ALTER COLUMN "role_id" DROP NOT NULL,
  ADD CONSTRAINT "invitations_kind_check"
    CHECK ("kind" IN ('seller-owner', 'staff', 'admin', 'agent')) NOT VALID,
  ADD CONSTRAINT "invitations_seller_id_check"
    CHECK (("kind" IN ('admin', 'agent')) = ("seller_id" IS NULL)) NOT VALID,
  ADD CONSTRAINT "invitations_role_id_check"
    CHECK (("kind" = 'agent') = ("role_id" IS NULL)) NOT VALID;

-- One pending invitation per Market, population and address (ADR-0045 decision 2: an email is
-- unique per Market and per population). The platform-scope key held every invitation without a
-- seller, so an agent invitation would have collided with a pending admin one for the same address
-- (Mohammad, Mojtaba on PR #1874): it is narrowed to the admin kind (same name, the repository maps
-- it to `already-pending`) and the agent kind gets a key of its own. invitations is a small table
-- (staff and admin invitations only), so the rebuild inside this transaction is short; dropping and
-- creating in one transaction leaves no window without the key.
DROP INDEX "identity"."invitations_market_id_email_pending_platform_key";
CREATE UNIQUE INDEX "invitations_market_id_email_pending_platform_key" ON "identity"."invitations" ("market_id", "email_normalized") WHERE "state" = 'pending' AND "seller_id" IS NULL AND "kind" = 'admin';
CREATE UNIQUE INDEX "invitations_market_id_email_agent_pending_key" ON "identity"."invitations" ("market_id", "email_normalized") WHERE "state" = 'pending' AND "kind" = 'agent';

-- CreateTable
CREATE TABLE "identity"."agent_access" (
    "account_id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "state_changed_at" TIMESTAMPTZ(6) NOT NULL,
    "version" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "agent_access_pkey" PRIMARY KEY ("account_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "agent_access_market_id_account_id_key" ON "identity"."agent_access"("market_id", "account_id");

-- CreateIndex
CREATE INDEX "agent_access_market_id_state_state_changed_at_idx" ON "identity"."agent_access"("market_id", "state", "state_changed_at");

-- AddForeignKey: the account of the same Market (data design C3); an agent account is never
-- deleted while its access row exists.
ALTER TABLE "identity"."agent_access" ADD CONSTRAINT "agent_access_market_id_account_id_fkey" FOREIGN KEY ("market_id", "account_id") REFERENCES "identity"."accounts"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- A new, empty table: its CHECKs are added valid.
ALTER TABLE "identity"."agent_access"
  ADD CONSTRAINT "agent_access_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "agent_access_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "agent_access_state_check" CHECK ("state" IN ('active', 'suspended')),
  ADD CONSTRAINT "agent_access_state_changed_at_check" CHECK ("state_changed_at" >= "created_at"),
  ADD CONSTRAINT "agent_access_version_check" CHECK ("version" >= 1);

-- Grants (docs/design/data/platform.md 10.2): an agent is suspended or reinstated, never removed,
-- so no DELETE; only the state, its instant and the version are ever updated.
GRANT SELECT, INSERT ON TABLE "identity"."agent_access" TO "mondapac_app";
GRANT UPDATE ("state", "state_changed_at", "version") ON TABLE "identity"."agent_access" TO "mondapac_app";
