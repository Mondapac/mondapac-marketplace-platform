-- Google One Tap (guest sign-up phase 4): the used nonces and the confirm tickets.
--   `nonce`: a credential that gave an answer. Kept until the credential fails its age check on every
--   node, so it never works twice. It says nothing about the person.
--   `ticket`: a person the provider vouched for who has no account yet, for the ten minutes of the
--   confirm step. Deleted by its use and by "Not now".
-- Only SHA-256 hashes of the nonce and the ticket are stored. Purged hourly. A new table: no backfill
-- and no lock on an existing one.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "identity"."one_tap_tokens" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "purpose" VARCHAR(16) NOT NULL,
    "token_hash" BYTEA NOT NULL,
    "provider" VARCHAR(16) NOT NULL,
    "subject" VARCHAR(255),
    "email" TEXT,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "one_tap_tokens_pkey" PRIMARY KEY ("market_id","purpose","token_hash")
);

-- CreateIndex
CREATE INDEX "one_tap_tokens_market_id_expires_at_idx" ON "identity"."one_tap_tokens"("market_id", "expires_at");

-- Hand-written: scope and value checks, the same bounds as external_identities and accounts. Exactly
-- a ticket holds a person.
ALTER TABLE "identity"."one_tap_tokens"
  ADD CONSTRAINT "one_tap_tokens_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "one_tap_tokens_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "one_tap_tokens_purpose_check" CHECK ("purpose" IN ('nonce', 'ticket')),
  ADD CONSTRAINT "one_tap_tokens_token_hash_check" CHECK (octet_length("token_hash") = 32),
  ADD CONSTRAINT "one_tap_tokens_provider_check" CHECK ("provider" IN ('google')),
  ADD CONSTRAINT "one_tap_tokens_person_check" CHECK (
    ("purpose" = 'ticket') = ("subject" IS NOT NULL)
    AND ("purpose" = 'ticket') = ("email" IS NOT NULL)),
  ADD CONSTRAINT "one_tap_tokens_subject_check" CHECK ("subject" ~ '^[\x21-\x7e]{1,255}$'),
  ADD CONSTRAINT "one_tap_tokens_email_check" CHECK (char_length("email") BETWEEN 3 AND 254),
  ADD CONSTRAINT "one_tap_tokens_expires_at_check" CHECK ("expires_at" > "created_at");

-- Added and deleted, never changed.
GRANT SELECT, INSERT, DELETE ON TABLE "identity"."one_tap_tokens" TO "mondapac_app";
