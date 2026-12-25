-- Marketing 3.1e: a buyer confirms with an emailed code before spending store credit.
--   1. identity.accounts.sign_in_changed_at: when a customer's sign-in details last changed. A
--      nullable column without a default: no rewrite and no backfill.
--   2. identity.credit_confirmation_codes: one code per session, only its HMAC-SHA-256. Rows live
--      minutes, are purged hourly and go with their session.
--   3. The throttle kind `credit-code.account` (wrong codes per account). The wider CHECK is NOT
--      VALID here and validated in the next migration, so no scan holds the table lock.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- AlterTable
ALTER TABLE "identity"."accounts" ADD COLUMN "sign_in_changed_at" TIMESTAMPTZ(6);

-- CreateTable
CREATE TABLE "identity"."credit_confirmation_codes" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "account_id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "code_hash" BYTEA,
    "attempts" SMALLINT NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "credit_confirmation_codes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "credit_confirmation_codes_market_id_expires_at_idx" ON "identity"."credit_confirmation_codes"("market_id", "expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "credit_confirmation_codes_market_id_session_id_key" ON "identity"."credit_confirmation_codes"("market_id", "session_id");

-- AddForeignKey
ALTER TABLE "identity"."credit_confirmation_codes" ADD CONSTRAINT "credit_confirmation_codes_market_id_session_id_fkey" FOREIGN KEY ("market_id", "session_id") REFERENCES "identity"."sessions"("market_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- Hand-written: scope and value checks, as on email_sign_in_codes.
ALTER TABLE "identity"."credit_confirmation_codes"
  ADD CONSTRAINT "credit_confirmation_codes_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "credit_confirmation_codes_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "credit_confirmation_codes_code_hash_check" CHECK ("code_hash" IS NULL OR octet_length("code_hash") = 32),
  ADD CONSTRAINT "credit_confirmation_codes_attempts_check" CHECK ("attempts" >= 0 AND ("attempts" = 0 OR "code_hash" IS NOT NULL)),
  ADD CONSTRAINT "credit_confirmation_codes_expires_at_check" CHECK ("expires_at" > "created_at");

-- Only the hash and the attempts ever change: a new request is a new row.
GRANT SELECT, INSERT, DELETE ON TABLE "identity"."credit_confirmation_codes" TO "mondapac_app";
GRANT UPDATE ("code_hash", "attempts") ON TABLE "identity"."credit_confirmation_codes" TO "mondapac_app";

ALTER TABLE "identity"."sign_in_throttles"
  DROP CONSTRAINT "sign_in_throttles_kind_check",
  ADD CONSTRAINT "sign_in_throttles_kind_check" CHECK ("kind" IN (
    'sign-in.account-origin', 'sign-in.account', 'sign-in.origin',
    'second-factor.account', 'mail.account', 'mail.origin', 'sign-out-others.account',
    'email-code.account', 'email-code.global', 'credit-code.account')) NOT VALID;
