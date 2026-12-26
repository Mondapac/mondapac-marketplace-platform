-- Tax section PR 0.6 (ADR-0073 decision 3.6): what the last sweep saw of a seller's buying gate, so
-- that `search` is told once when a seller closes for buying or opens again. No row means open, so
-- nothing is backfilled. It decides nothing: cart and checkout ask the gate live. A new table: no lock
-- on an existing row; the foreign key takes a short SHARE ROW EXCLUSIVE lock on seller_files.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "sellers"."buying_gate_states" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "closed_reason" TEXT,
    "changed_at" TIMESTAMPTZ(6) NOT NULL,
    "version" INTEGER NOT NULL,

    CONSTRAINT "buying_gate_states_pkey" PRIMARY KEY ("market_id","seller_id")
);

-- AddForeignKey
ALTER TABLE "sellers"."buying_gate_states" ADD CONSTRAINT "buying_gate_states_market_id_seller_id_fkey" FOREIGN KEY ("market_id", "seller_id") REFERENCES "sellers"."seller_files"("market_id", "seller_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written from here.
ALTER TABLE "sellers"."buying_gate_states"
  ADD CONSTRAINT "buying_gate_states_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "buying_gate_states_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "buying_gate_states_closed_reason_check" CHECK (
    "closed_reason" IN ('no-answer', 'not-settled', 'difference-overdue', 'not-registered')),
  ADD CONSTRAINT "buying_gate_states_version_check" CHECK ("version" >= 1);

GRANT SELECT, INSERT ON TABLE "sellers"."buying_gate_states" TO "mondapac_app";
GRANT UPDATE ("closed_reason", "changed_at", "version")
  ON TABLE "sellers"."buying_gate_states" TO "mondapac_app";
