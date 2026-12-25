-- Marketing 3.1c: an order store credit paid in full has no PaymentIntent and no fee, and that is
-- known: its row is `read` without a provider reference. A paid order that lost its PaymentIntent
-- stays `failed`. The wider CHECK is NOT VALID: checked on every new write at once, on the existing
-- rows by 20261225166260.
SET lock_timeout = '5s';

ALTER TABLE "payments"."fee_reads"
  DROP CONSTRAINT "fee_reads_provider_ref_check",
  ADD CONSTRAINT "fee_reads_provider_ref_check" CHECK (
    CASE
      WHEN "provider_ref" IS NULL THEN "state" IN ('failed', 'read') AND "kind" = 'payment-processing'
      WHEN "kind" = 'dispute' THEN "provider_ref" ~ '^(dp|du)_[A-Za-z0-9_]{1,200}$'
      ELSE "provider_ref" ~ '^pi_[A-Za-z0-9_]{1,200}$'
    END) NOT VALID;
