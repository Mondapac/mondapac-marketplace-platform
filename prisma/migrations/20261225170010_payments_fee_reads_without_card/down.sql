-- Reverses 20261225170010_payments_fee_reads_without_card. Refuses while an order without a card is
-- recorded: the version before takes only `failed` for it, which means an unknown fee.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "payments"."fee_reads" WHERE "provider_ref" IS NULL AND "state" = 'read') THEN
    RAISE EXCEPTION 'payments.fee_reads: orders paid in full with store credit exist';
  END IF;
END $$;

ALTER TABLE "payments"."fee_reads"
  DROP CONSTRAINT "fee_reads_provider_ref_check",
  ADD CONSTRAINT "fee_reads_provider_ref_check" CHECK (
    CASE
      WHEN "provider_ref" IS NULL THEN "state" = 'failed' AND "kind" = 'payment-processing'
      WHEN "kind" = 'dispute' THEN "provider_ref" ~ '^(dp|du)_[A-Za-z0-9_]{1,200}$'
      ELSE "provider_ref" ~ '^pi_[A-Za-z0-9_]{1,200}$'
    END);
