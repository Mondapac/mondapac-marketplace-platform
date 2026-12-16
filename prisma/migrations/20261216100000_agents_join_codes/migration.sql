-- The agents module, phase 2 B1 part 3a (ADR-0045 decision 3; data design
-- docs/design/data/agents.md 2.1): the schema and its first table, the join codes. A senior admin
-- issues a code for one email; identity sends the agent invitation with it. Only HMACs of the code
-- and of the email are stored, with the id of the key that made them. The content is written once:
-- only the attempt count, the reservation, the redemption and the closing change, and a closed,
-- redeemed or revoked code never opens again. The join (part 3b) reads and changes these rows.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "agents";

-- CreateTable
CREATE TABLE "agents"."join_codes" (
    "code_id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "invitation_id" UUID NOT NULL,
    "code_hmac" BYTEA NOT NULL,
    "email_hmac" BYTEA NOT NULL,
    "hmac_key_id" TEXT NOT NULL,
    "starting_rate_bps" INTEGER,
    "issued_by" UUID NOT NULL,
    "issued_at" TIMESTAMPTZ(6) NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "failed_attempts" SMALLINT NOT NULL DEFAULT 0,
    "reserved_until" TIMESTAMPTZ(6),
    "reserved_account_id" UUID,
    "redeemed_at" TIMESTAMPTZ(6),
    "redeemed_account_id" UUID,
    "closed_at" TIMESTAMPTZ(6),
    "revoked_at" TIMESTAMPTZ(6),
    "revoked_by" UUID,

    CONSTRAINT "join_codes_pkey" PRIMARY KEY ("code_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "join_codes_market_id_code_id_key" ON "agents"."join_codes"("market_id", "code_id");

-- CreateIndex
CREATE UNIQUE INDEX "join_codes_market_id_invitation_id_key" ON "agents"."join_codes"("market_id", "invitation_id");

-- CreateIndex
CREATE UNIQUE INDEX "join_codes_market_id_code_hmac_key" ON "agents"."join_codes"("market_id", "code_hmac");

-- Hand-written: scope, shape and state checks (data design 2.1).
ALTER TABLE "agents"."join_codes"
  ADD CONSTRAINT "join_codes_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "join_codes_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "join_codes_hmac_check" CHECK (octet_length("code_hmac") = 32 AND octet_length("email_hmac") = 32),
  ADD CONSTRAINT "join_codes_hmac_key_id_check" CHECK ("hmac_key_id" ~ '^k[1-9][0-9]{0,2}$'),
  ADD CONSTRAINT "join_codes_starting_rate_bps_check" CHECK ("starting_rate_bps" BETWEEN 0 AND 10000),
  ADD CONSTRAINT "join_codes_expires_at_check" CHECK ("expires_at" > "issued_at"),
  ADD CONSTRAINT "join_codes_failed_attempts_check" CHECK ("failed_attempts" BETWEEN 0 AND 5),
  ADD CONSTRAINT "join_codes_reserved_check" CHECK (("reserved_until" IS NULL) = ("reserved_account_id" IS NULL)),
  ADD CONSTRAINT "join_codes_redeemed_check" CHECK (("redeemed_at" IS NULL) = ("redeemed_account_id" IS NULL)),
  ADD CONSTRAINT "join_codes_redeemed_closed_check" CHECK ("redeemed_at" IS NULL OR "closed_at" IS NOT NULL),
  ADD CONSTRAINT "join_codes_revoked_check" CHECK (("revoked_at" IS NULL) = ("revoked_by" IS NULL)),
  ADD CONSTRAINT "join_codes_revoked_closed_check" CHECK ("revoked_at" IS NULL OR "closed_at" IS NOT NULL),
  ADD CONSTRAINT "join_codes_redeemed_or_revoked_check" CHECK ("redeemed_at" IS NULL OR "revoked_at" IS NULL),
  ADD CONSTRAINT "join_codes_closed_at_check" CHECK ("closed_at" IS NULL OR "closed_at" >= "issued_at");

-- One open code per email: the issue closes an expired or dead code of the same email first.
CREATE UNIQUE INDEX "join_codes_market_id_email_hmac_open_key"
  ON "agents"."join_codes" ("market_id", "email_hmac") WHERE "closed_at" IS NULL;

-- The content is written once; a closed, redeemed or revoked code never opens again, and the
-- attempt count never goes down.
CREATE FUNCTION "agents"."join_codes_guard"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW."code_id" IS DISTINCT FROM OLD."code_id"
     OR NEW."market_id" IS DISTINCT FROM OLD."market_id"
     OR NEW."tenant_id" IS DISTINCT FROM OLD."tenant_id"
     OR NEW."invitation_id" IS DISTINCT FROM OLD."invitation_id"
     OR NEW."code_hmac" IS DISTINCT FROM OLD."code_hmac"
     OR NEW."email_hmac" IS DISTINCT FROM OLD."email_hmac"
     OR NEW."hmac_key_id" IS DISTINCT FROM OLD."hmac_key_id"
     OR NEW."starting_rate_bps" IS DISTINCT FROM OLD."starting_rate_bps"
     OR NEW."issued_by" IS DISTINCT FROM OLD."issued_by"
     OR NEW."issued_at" IS DISTINCT FROM OLD."issued_at"
     OR NEW."expires_at" IS DISTINCT FROM OLD."expires_at" THEN
    RAISE EXCEPTION 'agents.join_codes: the content of a code never changes'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF (OLD."closed_at" IS NOT NULL AND NEW."closed_at" IS DISTINCT FROM OLD."closed_at")
     OR (OLD."redeemed_at" IS NOT NULL AND (NEW."redeemed_at" IS DISTINCT FROM OLD."redeemed_at"
         OR NEW."redeemed_account_id" IS DISTINCT FROM OLD."redeemed_account_id"))
     OR (OLD."revoked_at" IS NOT NULL AND (NEW."revoked_at" IS DISTINCT FROM OLD."revoked_at"
         OR NEW."revoked_by" IS DISTINCT FROM OLD."revoked_by"))
     OR NEW."failed_attempts" < OLD."failed_attempts" THEN
    RAISE EXCEPTION 'agents.join_codes: a closed, redeemed or revoked code never opens again'
      USING ERRCODE = 'restrict_violation';
  END IF;
  -- A closed code is final: no redemption, revocation, attempt or new reservation afterwards
  -- (redeem and revoke set closed_at in the same statement); only its reservation may be cleared.
  IF OLD."closed_at" IS NOT NULL
     AND (NEW."redeemed_at" IS DISTINCT FROM OLD."redeemed_at"
       OR NEW."redeemed_account_id" IS DISTINCT FROM OLD."redeemed_account_id"
       OR NEW."revoked_at" IS DISTINCT FROM OLD."revoked_at"
       OR NEW."revoked_by" IS DISTINCT FROM OLD."revoked_by"
       OR NEW."failed_attempts" IS DISTINCT FROM OLD."failed_attempts"
       OR (NEW."reserved_until" IS DISTINCT FROM OLD."reserved_until" AND NEW."reserved_until" IS NOT NULL)
       OR (NEW."reserved_account_id" IS DISTINCT FROM OLD."reserved_account_id"
           AND NEW."reserved_account_id" IS NOT NULL)) THEN
    RAISE EXCEPTION 'agents.join_codes: a closed code is final'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;

CREATE TRIGGER "join_codes_guard" BEFORE UPDATE ON "agents"."join_codes"
  FOR EACH ROW EXECUTE FUNCTION "agents"."join_codes_guard"();

-- Grants: insert and read; update only the attempt count, the reservation, the redemption and the
-- closing. No delete.
GRANT USAGE ON SCHEMA "agents" TO "mondapac_app";
GRANT SELECT, INSERT,
  UPDATE ("failed_attempts", "reserved_until", "reserved_account_id", "redeemed_at",
          "redeemed_account_id", "closed_at", "revoked_at", "revoked_by")
  ON TABLE "agents"."join_codes" TO "mondapac_app";
