-- Staff preview of a Draft language (ADR-0057 decision 10, language module build phase 8): one row
-- per preview link an admin starts. Only the SHA-256 of the one-time link token and of the preview
-- cookie are kept. The link is redeemed once (redeemed_at, set with the cookie hash), the preview
-- lasts at most one hour, and Exit ends it (ended_at). Rows are never deleted by the API.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "languages"."preview_sessions" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "language" VARCHAR(3) NOT NULL,
    "admin_account_id" UUID NOT NULL,
    "admin_session_id" UUID NOT NULL,
    "token_hash" BYTEA NOT NULL,
    "cookie_hash" BYTEA,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "redeemed_at" TIMESTAMPTZ(6),
    "ended_at" TIMESTAMPTZ(6),

    CONSTRAINT "preview_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "preview_sessions_market_id_token_hash_key" ON "languages"."preview_sessions"("market_id", "token_hash");

-- CreateIndex
CREATE UNIQUE INDEX "preview_sessions_market_id_cookie_hash_key" ON "languages"."preview_sessions"("market_id", "cookie_hash");

-- CreateIndex
CREATE INDEX "preview_sessions_market_id_admin_account_id_created_at_idx" ON "languages"."preview_sessions"("market_id", "admin_account_id", "created_at" DESC);

-- Hand-written: scope and value checks.
ALTER TABLE "languages"."preview_sessions"
  ADD CONSTRAINT "preview_sessions_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "preview_sessions_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "preview_sessions_language_check" CHECK ("language" ~ '^[a-z]{2,3}$'),
  ADD CONSTRAINT "preview_sessions_token_hash_check" CHECK (octet_length("token_hash") = 32),
  ADD CONSTRAINT "preview_sessions_cookie_hash_check" CHECK ("cookie_hash" IS NULL OR octet_length("cookie_hash") = 32),
  -- A link expires after at most one hour.
  ADD CONSTRAINT "preview_sessions_expires_check" CHECK ("expires_at" > "created_at" AND "expires_at" <= "created_at" + INTERVAL '1 hour'),
  -- The cookie exists exactly when the link was redeemed.
  ADD CONSTRAINT "preview_sessions_redeemed_check" CHECK (("redeemed_at" IS NULL) = ("cookie_hash" IS NULL)),
  ADD CONSTRAINT "preview_sessions_redeemed_at_check" CHECK ("redeemed_at" IS NULL OR "redeemed_at" >= "created_at"),
  ADD CONSTRAINT "preview_sessions_ended_at_check" CHECK ("ended_at" IS NULL OR "ended_at" >= "created_at");

-- Grants. A preview is inserted; redeeming sets the cookie hash and its time once, Exit sets the end.
-- Nothing else changes and the API deletes nothing.
GRANT SELECT, INSERT, UPDATE ("cookie_hash", "redeemed_at", "ended_at")
  ON TABLE "languages"."preview_sessions" TO "mondapac_app";
