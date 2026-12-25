-- Marketing plan PR 3.2 (R22): the one-way mark that stays of an erased customer's sign-in address,
-- so that the same person gets no second welcome or friend reward. Additive: the running version
-- neither reads nor writes this table; an account it erases meanwhile leaves no mark.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "identity"."email_marks" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "account_id" UUID,
    "key_version" SMALLINT NOT NULL,
    "email_hmac" BYTEA NOT NULL,
    "expires_at" TIMESTAMPTZ(6),

    CONSTRAINT "email_marks_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
ALTER TABLE "identity"."email_marks" ADD CONSTRAINT "email_marks_market_id_account_id_fkey" FOREIGN KEY ("market_id", "account_id") REFERENCES "identity"."accounts"("market_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- Hand-written: scope and shape checks. A row names a living account or has an expiry, never both.
ALTER TABLE "identity"."email_marks"
  ADD CONSTRAINT "email_marks_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "email_marks_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "email_marks_key_version_check" CHECK ("key_version" BETWEEN 1 AND 3),
  ADD CONSTRAINT "email_marks_email_hmac_check" CHECK (octet_length("email_hmac") = 32),
  ADD CONSTRAINT "email_marks_erased_check" CHECK (("account_id" IS NULL) = ("expires_at" IS NOT NULL)),
  -- The exact instant would lead back to the erased account through its audit row.
  ADD CONSTRAINT "email_marks_expires_at_check" CHECK ("expires_at" = date_trunc('month', "expires_at", 'UTC'));

-- Living accounts' rows: the read of an account's former addresses, and the cascade.
CREATE INDEX "email_marks_account_idx" ON "identity"."email_marks" ("market_id", "account_id")
  WHERE "account_id" IS NOT NULL;
-- Erased accounts' rows: the recognition of an address; then the hourly purge and the question
-- whether a mark was made with a key that is not set.
CREATE INDEX "email_marks_hmac_idx" ON "identity"."email_marks" ("market_id", "email_hmac")
  WHERE "expires_at" IS NOT NULL;
CREATE INDEX "email_marks_expires_idx" ON "identity"."email_marks" ("market_id", "key_version", "expires_at")
  WHERE "expires_at" IS NOT NULL;

-- Grants: the only change a row ever sees is the cut from its account.
GRANT SELECT, INSERT, DELETE ON TABLE "identity"."email_marks" TO "mondapac_app";
GRANT UPDATE ("account_id", "expires_at") ON TABLE "identity"."email_marks" TO "mondapac_app";
