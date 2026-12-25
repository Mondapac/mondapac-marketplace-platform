-- Seller sign-up with an emailed code (ADR-0071 decision 6).
--   identity.seller_sign_up_requests: one request per address and Market (a new one replaces the
--   older, so a new code voids the old). It is not an account and holds no account id. Only hashes of
--   the reference, the browser token and the code are stored. Rows live about an hour and are purged
--   hourly. A new table: no backfill and no lock on an existing one. The throttle kinds stay as they
--   are: sellers use `email-code.account` and `email-code.global` with keys of their own.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "identity"."seller_sign_up_requests" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "email_typed" TEXT NOT NULL,
    "email_normalized" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    "reference_hash" BYTEA,
    "browser_token_hash" BYTEA,
    "code_hash" BYTEA,
    "attempts" SMALLINT NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "verified_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "seller_sign_up_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "seller_sign_up_requests_market_id_email_normalized_key" ON "identity"."seller_sign_up_requests"("market_id", "email_normalized");

-- CreateIndex
CREATE UNIQUE INDEX "seller_sign_up_requests_market_id_reference_hash_key" ON "identity"."seller_sign_up_requests"("market_id", "reference_hash");

-- CreateIndex
CREATE UNIQUE INDEX "seller_sign_up_requests_market_id_browser_token_hash_key" ON "identity"."seller_sign_up_requests"("market_id", "browser_token_hash");

-- Hand-written: the shape rules of email_sign_in_codes, and one holder at a time: the reference or
-- the browser that swapped it. Only that browser can enter a code.
ALTER TABLE "identity"."seller_sign_up_requests"
  ADD CONSTRAINT "seller_sign_up_requests_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "seller_sign_up_requests_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "seller_sign_up_requests_email_check" CHECK (
    char_length("email_typed") BETWEEN 3 AND 254
    AND char_length("email_normalized") BETWEEN 3 AND 254),
  ADD CONSTRAINT "seller_sign_up_requests_display_name_check" CHECK (
    char_length("display_name") BETWEEN 1 AND 100
    AND "display_name" = btrim("display_name")
    AND "display_name" !~ '[\u0001-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]'),
  ADD CONSTRAINT "seller_sign_up_requests_holder_check" CHECK (
    num_nonnulls("reference_hash", "browser_token_hash") = 1),
  ADD CONSTRAINT "seller_sign_up_requests_reference_hash_check" CHECK (
    "reference_hash" IS NULL OR octet_length("reference_hash") = 32),
  ADD CONSTRAINT "seller_sign_up_requests_browser_token_hash_check" CHECK (
    "browser_token_hash" IS NULL OR octet_length("browser_token_hash") = 32),
  ADD CONSTRAINT "seller_sign_up_requests_code_hash_check" CHECK (
    "code_hash" IS NULL OR octet_length("code_hash") = 32),
  ADD CONSTRAINT "seller_sign_up_requests_attempts_check" CHECK ("attempts" >= 0),
  ADD CONSTRAINT "seller_sign_up_requests_expires_at_check" CHECK ("expires_at" > "created_at"),
  ADD CONSTRAINT "seller_sign_up_requests_verified_check" CHECK (
    "verified_at" IS NULL OR ("code_hash" IS NOT NULL AND "browser_token_hash" IS NOT NULL)),
  ADD CONSTRAINT "seller_sign_up_requests_completed_check" CHECK (
    "completed_at" IS NULL OR "verified_at" IS NOT NULL);

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "identity"."seller_sign_up_requests" TO "mondapac_app";
