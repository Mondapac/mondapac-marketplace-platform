-- "Login as Seller" (SEL-08, ADR-0088): an admin looks at an approved seller's panel, view only.
--   identity.acting_sessions: one opening of a seller's panel by one admin. Never a row of
--   identity.sessions, so nothing that reads a seller's or an admin's sessions can take it for one.
--   Only hashes of the hand-over token (one use, 60 seconds) and of the session token are stored.
--   identity.acting_session_views: which pages of one opening are already in the audit log.
-- Two new tables: no backfill. The foreign keys take a short lock on the tables they refer to.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "identity"."acting_sessions" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "admin_account_id" UUID NOT NULL,
    "admin_session_id" UUID NOT NULL,
    "seller_id" UUID NOT NULL,
    "owner_account_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "handover_hash" BYTEA,
    "handover_expires_at" TIMESTAMPTZ(6) NOT NULL,
    "token_hash" BYTEA,
    "redeemed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "last_seen_at" TIMESTAMPTZ(6) NOT NULL,
    "idle_timeout_seconds" INTEGER NOT NULL,
    "absolute_expires_at" TIMESTAMPTZ(6) NOT NULL,
    "ended_at" TIMESTAMPTZ(6),
    "ended_reason" TEXT,

    CONSTRAINT "acting_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "identity"."acting_session_views" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "acting_session_id" UUID NOT NULL,
    "view" VARCHAR(100) NOT NULL,
    "target_id" UUID NOT NULL,
    "viewed_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "acting_session_views_pkey" PRIMARY KEY ("market_id","acting_session_id","view","target_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "acting_sessions_market_id_id_key" ON "identity"."acting_sessions"("market_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "acting_sessions_market_id_handover_hash_key" ON "identity"."acting_sessions"("market_id", "handover_hash");

-- CreateIndex
CREATE UNIQUE INDEX "acting_sessions_market_id_token_hash_key" ON "identity"."acting_sessions"("market_id", "token_hash");

-- CreateIndex
CREATE INDEX "acting_sessions_market_id_admin_account_id_created_at_idx" ON "identity"."acting_sessions"("market_id", "admin_account_id", "created_at");

-- CreateIndex
CREATE INDEX "acting_sessions_market_id_admin_session_id_idx" ON "identity"."acting_sessions"("market_id", "admin_session_id");

-- CreateIndex
CREATE INDEX "acting_sessions_market_id_owner_account_id_idx" ON "identity"."acting_sessions"("market_id", "owner_account_id");

-- CreateIndex
CREATE INDEX "acting_sessions_market_id_seller_id_idx" ON "identity"."acting_sessions"("market_id", "seller_id");

-- CreateIndex
CREATE INDEX "acting_sessions_market_id_absolute_expires_at_idx" ON "identity"."acting_sessions"("market_id", "absolute_expires_at");

-- AddForeignKey
ALTER TABLE "identity"."acting_sessions" ADD CONSTRAINT "acting_sessions_market_id_admin_account_id_fkey" FOREIGN KEY ("market_id", "admin_account_id") REFERENCES "identity"."accounts"("market_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "identity"."acting_sessions" ADD CONSTRAINT "acting_sessions_market_id_owner_account_id_fkey" FOREIGN KEY ("market_id", "owner_account_id") REFERENCES "identity"."accounts"("market_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "identity"."acting_sessions" ADD CONSTRAINT "acting_sessions_market_id_admin_session_id_fkey" FOREIGN KEY ("market_id", "admin_session_id") REFERENCES "identity"."sessions"("market_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "identity"."acting_sessions" ADD CONSTRAINT "acting_sessions_market_id_seller_id_fkey" FOREIGN KEY ("market_id", "seller_id") REFERENCES "identity"."seller_access"("market_id", "seller_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "identity"."acting_session_views" ADD CONSTRAINT "acting_session_views_market_id_acting_session_id_fkey" FOREIGN KEY ("market_id", "acting_session_id") REFERENCES "identity"."acting_sessions"("market_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- Hand-written: one opening at a time per admin, whatever two requests do at once.
CREATE UNIQUE INDEX "acting_sessions_one_open_per_admin_key" ON "identity"."acting_sessions"("market_id", "admin_account_id") WHERE "ended_at" IS NULL;

-- Hand-written: the shape rules, and one secret at a time: the hand-over token until it is used,
-- then the session token.
ALTER TABLE "identity"."acting_sessions"
  ADD CONSTRAINT "acting_sessions_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "acting_sessions_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "acting_sessions_accounts_check" CHECK ("admin_account_id" <> "owner_account_id"),
  ADD CONSTRAINT "acting_sessions_reason_check" CHECK (
    "reason" IN ('support-request', 'fault-check', 'compliance-check', 'other')),
  ADD CONSTRAINT "acting_sessions_handover_hash_check" CHECK (
    "handover_hash" IS NULL OR octet_length("handover_hash") = 32),
  ADD CONSTRAINT "acting_sessions_token_hash_check" CHECK (
    "token_hash" IS NULL OR octet_length("token_hash") = 32),
  ADD CONSTRAINT "acting_sessions_one_secret_check" CHECK (num_nonnulls("handover_hash", "token_hash") = 1),
  ADD CONSTRAINT "acting_sessions_redeemed_check" CHECK (("token_hash" IS NULL) = ("redeemed_at" IS NULL)),
  ADD CONSTRAINT "acting_sessions_lifetime_check" CHECK (
    "idle_timeout_seconds" BETWEEN 1 AND 1800
    AND "handover_expires_at" > "created_at"
    AND "absolute_expires_at" > "created_at"
    AND "absolute_expires_at" <= "created_at" + INTERVAL '30 minutes'),
  ADD CONSTRAINT "acting_sessions_ended_check" CHECK (
    ("ended_at" IS NULL) = ("ended_reason" IS NULL)
    AND ("ended_reason" IS NULL OR "ended_reason" ~ '^[a-z][a-z-]{0,63}$'));

ALTER TABLE "identity"."acting_session_views"
  ADD CONSTRAINT "acting_session_views_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "acting_session_views_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "acting_session_views_view_check" CHECK ("view" ~ '^[a-z][a-z0-9.-]{0,99}$');

GRANT SELECT, INSERT, DELETE ON TABLE "identity"."acting_sessions" TO "mondapac_app";
GRANT UPDATE ("handover_hash", "token_hash", "redeemed_at", "last_seen_at", "ended_at", "ended_reason") ON TABLE "identity"."acting_sessions" TO "mondapac_app";
GRANT SELECT, INSERT, DELETE ON TABLE "identity"."acting_session_views" TO "mondapac_app";
