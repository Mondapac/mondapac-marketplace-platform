-- Buyer sign-in redesign, phase 1: sign-in with an emailed one-time code (design v3, owner
-- decision Q1 of 3 Dec 2026).
--   1. identity.email_sign_in_codes: one request per address and Market (a new one replaces the
--      older, so a new code voids the old). It holds no account id. Only the SHA-256 of the
--      browser token and the HMAC-SHA-256 of the code are stored. Rows live minutes and are
--      purged hourly. A new table: no backfill and no lock on an existing one.
--   2. Two throttle kinds: `email-code.account` (wrong codes per address, across codes; it carries
--      the address key, so a password reset clears it like every address kind) and
--      `email-code.global` (codes mailed per Market per hour; one fixed key, no address key).
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "identity"."email_sign_in_codes" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "email_typed" TEXT NOT NULL,
    "email_normalized" TEXT NOT NULL,
    "browser_token_hash" BYTEA NOT NULL,
    "code_hash" BYTEA,
    "attempts" SMALLINT NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "verified_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "email_sign_in_codes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "email_sign_in_codes_market_id_email_normalized_key" ON "identity"."email_sign_in_codes"("market_id", "email_normalized");

-- CreateIndex
CREATE UNIQUE INDEX "email_sign_in_codes_market_id_browser_token_hash_key" ON "identity"."email_sign_in_codes"("market_id", "browser_token_hash");

-- Hand-written: the same shape rules as sign_in_challenges. A code is verified only once mailed
-- and completed only once verified; the lengths bound what a request can store.
ALTER TABLE "identity"."email_sign_in_codes"
  ADD CONSTRAINT "email_sign_in_codes_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "email_sign_in_codes_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "email_sign_in_codes_email_check" CHECK (
    char_length("email_typed") BETWEEN 3 AND 254
    AND char_length("email_normalized") BETWEEN 3 AND 254),
  ADD CONSTRAINT "email_sign_in_codes_browser_token_hash_check" CHECK (octet_length("browser_token_hash") = 32),
  ADD CONSTRAINT "email_sign_in_codes_code_hash_check" CHECK ("code_hash" IS NULL OR octet_length("code_hash") = 32),
  ADD CONSTRAINT "email_sign_in_codes_attempts_check" CHECK ("attempts" >= 0),
  ADD CONSTRAINT "email_sign_in_codes_expires_at_check" CHECK ("expires_at" > "created_at"),
  ADD CONSTRAINT "email_sign_in_codes_verified_check" CHECK ("verified_at" IS NULL OR "code_hash" IS NOT NULL),
  ADD CONSTRAINT "email_sign_in_codes_completed_check" CHECK ("completed_at" IS NULL OR "verified_at" IS NOT NULL);

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "identity"."email_sign_in_codes" TO "mondapac_app";

-- The two counters (a new throttle kind is a migration, data design 3.5).
ALTER TABLE "identity"."sign_in_throttles"
  DROP CONSTRAINT "sign_in_throttles_kind_check",
  ADD CONSTRAINT "sign_in_throttles_kind_check" CHECK ("kind" IN (
    'sign-in.account-origin', 'sign-in.account', 'sign-in.origin',
    'second-factor.account', 'mail.account', 'mail.origin', 'sign-out-others.account',
    'email-code.account', 'email-code.global'));

-- The global counter has no address key, like the origin kinds.
ALTER TABLE "identity"."sign_in_throttles"
  DROP CONSTRAINT "sign_in_throttles_account_key_check",
  ADD CONSTRAINT "sign_in_throttles_account_key_check" CHECK (
    ("account_key" IS NULL) = ("kind" IN ('sign-in.origin', 'mail.origin', 'email-code.global'))
    AND ("account_key" IS NULL OR octet_length("account_key") = 32));
