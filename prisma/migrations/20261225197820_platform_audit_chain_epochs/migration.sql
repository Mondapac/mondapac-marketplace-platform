-- Recovery of the audit chain (audit log PR 3.3; docs/design/data/platform.md 11.13, platform-audit.md 9.1):
-- one row per chain epoch an operator opened after a break or a restore. Epoch 1 has no row. One new, empty
-- table; no existing row is read or changed.
SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "platform"."audit_chain_epochs" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "epoch" INTEGER NOT NULL,
    "reason_code" TEXT NOT NULL,
    "genesis_epoch" INTEGER NOT NULL,
    "genesis_chain_seq" BIGINT NOT NULL,
    "genesis_prev_hash" BYTEA NOT NULL,
    "genesis_hash_version" SMALLINT NOT NULL,
    "start_occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "start_audit_log_id" UUID NOT NULL,
    "closed_chain_seq" BIGINT NOT NULL,
    "disputed_chain_seq" BIGINT,
    "opened_at" TIMESTAMPTZ(6) NOT NULL,
    "correlation_id" TEXT NOT NULL,

    CONSTRAINT "audit_chain_epochs_pkey" PRIMARY KEY ("market_id","epoch")
);

-- Hand-written (database-designer): docs/design/data/platform.md 11.13. No foreign key to the seal the epoch
-- continues from, nor from a seal to its epoch: epoch 1 has no row, and old seals may be dropped one day.
-- The verifier checks both.
ALTER TABLE "platform"."audit_chain_epochs"
  ADD CONSTRAINT "audit_chain_epochs_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "audit_chain_epochs_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "audit_chain_epochs_epoch_check" CHECK ("epoch" >= 2),
  ADD CONSTRAINT "audit_chain_epochs_reason_code_check"
    CHECK ("reason_code" IN ('broken-link', 'foreign-seal', 'watermark-future', 'operator-error', 'rows-lost', 'restore')),
  -- Position 0 is the genesis of a later epoch that never sealed a row. Epoch 1 has no such target.
  ADD CONSTRAINT "audit_chain_epochs_genesis_check"
    CHECK ("genesis_epoch" >= 1 AND "genesis_epoch" < "epoch"
       AND ("genesis_chain_seq" >= 1 OR ("genesis_chain_seq" = 0 AND "genesis_epoch" > 1))),
  ADD CONSTRAINT "audit_chain_epochs_genesis_prev_hash_check" CHECK (octet_length("genesis_prev_hash") = 32),
  ADD CONSTRAINT "audit_chain_epochs_genesis_hash_version_check" CHECK ("genesis_hash_version" IN (1)),
  -- What the closed epoch held as it was closed, and where the copy outside first disagreed with it.
  ADD CONSTRAINT "audit_chain_epochs_closed_chain_seq_check" CHECK ("closed_chain_seq" >= "genesis_chain_seq"),
  ADD CONSTRAINT "audit_chain_epochs_disputed_chain_seq_check"
    CHECK ("disputed_chain_seq" BETWEEN 1 AND "closed_chain_seq"),
  -- Times a JavaScript Date can hold; the starting time in whole milliseconds, like the row it names.
  ADD CONSTRAINT "audit_chain_epochs_start_occurred_at_check"
    CHECK ("start_occurred_at" = date_trunc('milliseconds', "start_occurred_at", 'UTC')
       AND "start_occurred_at" >= '2000-01-01 00:00:00+00' AND "start_occurred_at" <= "opened_at"),
  ADD CONSTRAINT "audit_chain_epochs_opened_at_check" CHECK ("opened_at" < '10000-01-01 00:00:00+00'),
  ADD CONSTRAINT "audit_chain_epochs_correlation_id_check" CHECK ("correlation_id" ~ '^[A-Za-z0-9._-]{8,128}$');

-- The genesis of a later epoch is a checkpoint at position 0. Epoch 1 has none, as before.
ALTER TABLE "platform"."audit_chain_checkpoint"
  DROP CONSTRAINT "audit_chain_checkpoint_chain_seq_check",
  ADD CONSTRAINT "audit_chain_checkpoint_chain_seq_check"
    CHECK ("chain_seq" >= 1 OR ("chain_seq" = 0 AND "epoch" > 1));

-- Append-only, as the seal (11.5).
CREATE TRIGGER "audit_chain_epochs_no_update_delete"
  BEFORE UPDATE OR DELETE ON "platform"."audit_chain_epochs"
  FOR EACH ROW EXECUTE FUNCTION "platform"."audit_chain_reject_mutation"();

CREATE TRIGGER "audit_chain_epochs_no_truncate"
  BEFORE TRUNCATE ON "platform"."audit_chain_epochs"
  FOR EACH STATEMENT EXECUTE FUNCTION "platform"."audit_chain_reject_mutation"();

-- Grants (database-designer): docs/design/data/platform.md 11.13. Everyone reads the epochs; only the operator
-- command opens one, with its genesis checkpoint. Neither the API nor the worker can.
GRANT SELECT ON TABLE "platform"."audit_chain_epochs" TO "mondapac_app";
GRANT INSERT ON TABLE "platform"."audit_chain_epochs", "platform"."audit_chain_checkpoint" TO "mondapac_operator";
