-- Tax section PR 4.1 (ADR-0073 decision 2.6): an approved seller reports a change of its own
-- indirect-tax registration. A new, empty table. Its foreign key locks
-- sellers.seller_tax_profiles for a moment; no existing row is read or changed.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "sellers"."tax_reports" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "registered" BOOLEAN NOT NULL,
    "effective_from_local" DATE,
    "effective_zone" TEXT NOT NULL,
    "account_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "status" TEXT NOT NULL,
    "refusal" TEXT,
    "closed_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL,

    CONSTRAINT "tax_reports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "tax_reports_market_id_seller_id_created_at_idx" ON "sellers"."tax_reports"("market_id", "seller_id", "created_at");

-- AddForeignKey
ALTER TABLE "sellers"."tax_reports" ADD CONSTRAINT "tax_reports_market_id_seller_id_fkey" FOREIGN KEY ("market_id", "seller_id") REFERENCES "sellers"."seller_tax_profiles"("market_id", "seller_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written: one open report per seller; it also serves the admins' list of open checks.
CREATE UNIQUE INDEX "tax_reports_one_open_key"
  ON "sellers"."tax_reports" ("market_id", "seller_id") WHERE "status" = 'open';

-- Hand-written: CHECKs.
ALTER TABLE "sellers"."tax_reports"
  ADD CONSTRAINT "tax_reports_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "tax_reports_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "tax_reports_effective_zone_check" CHECK (char_length("effective_zone") BETWEEN 1 AND 64),
  ADD CONSTRAINT "tax_reports_effective_from_check" CHECK ("effective_from_local" >= DATE '1970-01-01'),
  ADD CONSTRAINT "tax_reports_status_check" CHECK (
    "status" IN ('open', 'matched', 'recorded', 'turned-down', 'withdrawn')),
  ADD CONSTRAINT "tax_reports_refusal_check" CHECK (
    ("status" = 'turned-down') = ("refusal" IS NOT NULL)
    AND ("refusal" IS NULL OR "refusal" IN ('no-document', 'document-unclear', 'other-status'))),
  ADD CONSTRAINT "tax_reports_closed_check" CHECK (
    ("status" = 'open') = ("closed_at" IS NULL)
    AND ("closed_at" IS NULL OR "closed_at" >= "created_at")),
  ADD CONSTRAINT "tax_reports_version_check" CHECK ("version" >= 1);

-- Grants (least privilege). A report is never deleted; only what ends it changes.
GRANT SELECT, INSERT ON TABLE "sellers"."tax_reports" TO "mondapac_app";
GRANT UPDATE ("status", "refusal", "closed_at", "version") ON TABLE "sellers"."tax_reports" TO "mondapac_app";
