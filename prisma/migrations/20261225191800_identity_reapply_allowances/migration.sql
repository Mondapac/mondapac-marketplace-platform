-- One more application for a seller past the re-application limit (sellers design R-7; seller
-- sign-up journey 2.3b). Whether an extra one is open, false for every row of today, and the
-- append-only record of who allowed it and why. The reason is encrypted under the seller's subject
-- key, as in `access_decisions`. The default keeps an API of the version before this one working:
-- it neither reads nor writes the column.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- AlterTable
ALTER TABLE "identity"."seller_access" ADD COLUMN "extra_reapply" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "identity"."reapply_allowances" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "reason_ciphertext" TEXT NOT NULL,
    "allowed_by_account_id" UUID NOT NULL,
    "allowed_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "reapply_allowances_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "reapply_allowances_market_id_seller_id_allowed_at_idx" ON "identity"."reapply_allowances"("market_id", "seller_id", "allowed_at");

-- AddForeignKey
ALTER TABLE "identity"."reapply_allowances" ADD CONSTRAINT "reapply_allowances_market_id_seller_id_fkey" FOREIGN KEY ("market_id", "seller_id") REFERENCES "identity"."seller_access"("market_id", "seller_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written from here (docs/design/data/identity.md 3.9, 3.17 and section 7).
ALTER TABLE "identity"."seller_access"
  ADD CONSTRAINT "seller_access_extra_reapply_check" CHECK (NOT "extra_reapply" OR "state" = 'rejected');

ALTER TABLE "identity"."reapply_allowances"
  ADD CONSTRAINT "reapply_allowances_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "reapply_allowances_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$');

-- Append-only by privilege.
GRANT SELECT, INSERT ON TABLE "identity"."reapply_allowances" TO "mondapac_app";
