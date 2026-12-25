-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Seller panel upgrade 0.3 (Hassan R15): keys a default seller role gained after stores already
-- used it, and the team access revision each store has reached. Two new tables, no backfill: an
-- existing store has no row, so its members keep today's keys until the owner confirms once. The
-- seed routine writes the additions, so an older API node keeps granting only role_permissions.
-- The foreign keys take a short lock on identity.roles and identity.seller_access.

-- CreateTable
CREATE TABLE "identity"."role_access_additions" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "role_id" UUID NOT NULL,
    "permission_key" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,

    CONSTRAINT "role_access_additions_pkey" PRIMARY KEY ("market_id","role_id","permission_key")
);

-- CreateTable
CREATE TABLE "identity"."seller_team_access" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "confirmed_by_account_id" UUID,
    "reached_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "seller_team_access_pkey" PRIMARY KEY ("market_id","seller_id","revision")
);

-- AddForeignKey
ALTER TABLE "identity"."role_access_additions" ADD CONSTRAINT "role_access_additions_market_id_role_id_fkey" FOREIGN KEY ("market_id", "role_id") REFERENCES "identity"."roles"("market_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "identity"."seller_team_access" ADD CONSTRAINT "seller_team_access_market_id_seller_id_fkey" FOREIGN KEY ("market_id", "seller_id") REFERENCES "identity"."seller_access"("market_id", "seller_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- Hand-written: scope and value checks.
ALTER TABLE "identity"."role_access_additions"
  ADD CONSTRAINT "role_access_additions_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "role_access_additions_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "role_access_additions_permission_key_check" CHECK (
    "permission_key" ~ '^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*){2}$'
    AND char_length("permission_key") <= 128),
  ADD CONSTRAINT "role_access_additions_revision_check" CHECK ("revision" BETWEEN 1 AND 10000);

ALTER TABLE "identity"."seller_team_access"
  ADD CONSTRAINT "seller_team_access_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "seller_team_access_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "seller_team_access_revision_check" CHECK ("revision" BETWEEN 1 AND 10000);

-- Rows are added or removed, never edited; a store's steps are append-only (the purge of an
-- unverified seller removes them through the cascade).
GRANT SELECT, INSERT, DELETE ON TABLE "identity"."role_access_additions" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "identity"."seller_team_access" TO "mondapac_app";
