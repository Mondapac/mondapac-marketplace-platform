-- The agents module, phase 2 B1 part 3b (ADR-0045 decision 3; data design
-- docs/design/data/agents.md 2.1, 2.2 and 3): the join. An agent with the invitation link and the
-- join code becomes an agent account in identity, then an `agents` row here, with the business
-- identifier sealed under the agent's own data key. The code row is redeemed by the reserved
-- account only. agents' outbox is new (agent-joined). Mojtaba's two checks of PR #1887 are added
-- to the join codes: a redemption names the reserved account, and a dead code is closed.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- Mojtaba (PR #1887): a redemption is by the reserved account, and five wrong codes close the row
-- in the same UPDATE. No row breaks either today (part 3a never redeems or counts an attempt). A
-- redeemed row keeps its reservation: NULL never passes the first check (Mojtaba, part 3b).
ALTER TABLE "agents"."join_codes"
  ADD CONSTRAINT "join_codes_redeemed_reserved_check"
    CHECK (
      "redeemed_account_id" IS NULL
      OR ("reserved_account_id" IS NOT NULL AND "redeemed_account_id" = "reserved_account_id")
    ),
  ADD CONSTRAINT "join_codes_dead_closed_check"
    CHECK ("failed_attempts" < 5 OR "closed_at" IS NOT NULL);

-- The redeem finds the open row reserved for the signed-in agent account: at most one (a new
-- account id per reservation).
CREATE UNIQUE INDEX "join_codes_market_id_reserved_account_id_open_key"
  ON "agents"."join_codes" ("market_id", "reserved_account_id")
  WHERE "reserved_account_id" IS NOT NULL AND "closed_at" IS NULL;

-- CreateTable
CREATE TABLE "agents"."agents" (
    "agent_id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "account_id" UUID NOT NULL,
    "display_name" TEXT NOT NULL,
    "identifier_scheme" TEXT,
    "identifier_sealed" TEXT,
    "identifier_hmac" BYTEA,
    "hmac_key_id" TEXT,
    "tax_registered" BOOLEAN NOT NULL,
    "erased_at" TIMESTAMPTZ(6),
    "time_zone" TEXT NOT NULL,
    "joined_via_code_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "agents_pkey" PRIMARY KEY ("agent_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "agents_market_id_agent_id_key" ON "agents"."agents"("market_id", "agent_id");

-- CreateIndex
CREATE UNIQUE INDEX "agents_market_id_account_id_key" ON "agents"."agents"("market_id", "account_id");

-- CreateIndex
CREATE UNIQUE INDEX "agents_market_id_joined_via_code_id_key" ON "agents"."agents"("market_id", "joined_via_code_id");

-- AddForeignKey
ALTER TABLE "agents"."agents" ADD CONSTRAINT "agents_market_id_joined_via_code_id_fkey" FOREIGN KEY ("market_id", "joined_via_code_id") REFERENCES "agents"."join_codes"("market_id", "code_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written: scope, shape and the erasure rule (data design 2.2). The identifier, its scheme,
-- its HMAC and the HMAC's key are all set until the identifier is erased, and all null after.
ALTER TABLE "agents"."agents"
  ADD CONSTRAINT "agents_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "agents_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "agents_display_name_check" CHECK (char_length("display_name") BETWEEN 1 AND 120),
  ADD CONSTRAINT "agents_identifier_scheme_check" CHECK ("identifier_scheme" ~ '^[a-z0-9-]{2,32}$'),
  ADD CONSTRAINT "agents_identifier_sealed_check" CHECK ("identifier_sealed" ~ '^v[0-9]+\.[A-Za-z0-9_-]+$'),
  ADD CONSTRAINT "agents_identifier_hmac_check" CHECK (octet_length("identifier_hmac") = 32),
  ADD CONSTRAINT "agents_hmac_key_id_check" CHECK ("hmac_key_id" ~ '^k[1-9][0-9]{0,2}$'),
  ADD CONSTRAINT "agents_identifier_erased_check" CHECK (
    ("erased_at" IS NULL) = ("identifier_sealed" IS NOT NULL)
    AND ("erased_at" IS NULL) = ("identifier_scheme" IS NOT NULL)
    AND ("erased_at" IS NULL) = ("identifier_hmac" IS NOT NULL)
    AND ("erased_at" IS NULL) = ("hmac_key_id" IS NOT NULL)),
  ADD CONSTRAINT "agents_time_zone_check" CHECK (char_length("time_zone") BETWEEN 1 AND 64),
  ADD CONSTRAINT "agents_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "agents_updated_at_check" CHECK ("updated_at" >= "created_at");

-- Duplicates of one business identifier are found by its HMAC, never by opening the value.
CREATE INDEX "agents_market_id_identifier_hmac_idx"
  ON "agents"."agents" ("market_id", "identifier_hmac") WHERE "identifier_hmac" IS NOT NULL;

-- CreateTable: agents' outbox, as every module's (settings_outbox is the model).
CREATE TABLE "agents"."outbox" (
    "event_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "aggregate_type" TEXT NOT NULL,
    "aggregate_id" UUID NOT NULL,
    "aggregate_version" INTEGER NOT NULL,
    "correlation_id" TEXT NOT NULL,
    "causation_id" UUID,
    "payload" JSONB NOT NULL,
    "published_at" TIMESTAMPTZ(6),

    CONSTRAINT "outbox_pkey" PRIMARY KEY ("event_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "outbox_market_id_aggregate_id_aggregate_version_key" ON "agents"."outbox"("market_id", "aggregate_id", "aggregate_version");

ALTER TABLE "agents"."outbox"
  ADD CONSTRAINT "outbox_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "outbox_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "outbox_type_check" CHECK ("type" ~ '^agents\.[a-z0-9-]+\.v[1-9][0-9]*$'),
  ADD CONSTRAINT "outbox_aggregate_type_check" CHECK ("aggregate_type" ~ '^[a-z][a-z0-9-]*$'),
  ADD CONSTRAINT "outbox_aggregate_version_check" CHECK ("aggregate_version" >= 1),
  ADD CONSTRAINT "outbox_correlation_id_check" CHECK ("correlation_id" ~ '^[A-Za-z0-9._-]{8,128}$'),
  ADD CONSTRAINT "outbox_payload_check" CHECK (jsonb_typeof("payload") = 'object');

-- The relay reads the unpublished rows of a Market in event order.
CREATE INDEX "outbox_market_id_event_id_unpublished_idx"
  ON "agents"."outbox" ("market_id", "event_id") WHERE "published_at" IS NULL;

-- Grants: an agent row is inserted at the join; only its profile, identifier, erasure, version and
-- update time change later (the account, the code and the creation never do). No delete.
GRANT SELECT, INSERT,
  UPDATE ("display_name", "identifier_scheme", "identifier_sealed", "identifier_hmac",
          "hmac_key_id", "tax_registered", "erased_at", "time_zone", "version", "updated_at")
  ON TABLE "agents"."agents" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("published_at") ON TABLE "agents"."outbox" TO "mondapac_app";
