-- Reviews v2 phase 5: customer notices. A buyer's in-app notice is addressed to one customer
-- account (`audience = 'customer'`, `account_id` set, no seller): what happened to the buyer's own
-- review (held, released, hidden or removed with the reason code, restored, the shop replied).
-- No text and no personal data beyond the account id: `params` holds ids and codes only. The
-- buyer's list and count use the new (market_id, account_id, id DESC) index. Retention 90 days, at
-- most 50 notices per customer and kind (the purge job and the writer delete the rest).

-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- AlterTable
ALTER TABLE "notifications"."in_app_notices" ADD COLUMN "account_id" UUID;

-- CreateIndex: the customer's list and count, newest first.
CREATE INDEX "in_app_notices_market_id_account_id_id_idx" ON "notifications"."in_app_notices"("market_id", "account_id", "id" DESC);

-- Hand-written: the audience may be a customer, and the account is set for a customer only.
ALTER TABLE "notifications"."in_app_notices"
  DROP CONSTRAINT "in_app_notices_audience_check",
  ADD CONSTRAINT "in_app_notices_audience_check" CHECK ("audience" IN ('seller', 'admin', 'customer')),
  ADD CONSTRAINT "in_app_notices_account_id_check" CHECK (("audience" = 'customer') = ("account_id" IS NOT NULL));
