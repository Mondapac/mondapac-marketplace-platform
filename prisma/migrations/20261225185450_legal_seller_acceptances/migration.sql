-- Who accepted which version of which seller document, when, for which seller (VER-11; seller
-- sign-up journey PR 0.5a): the Seller terms and the licence statement, one row each. Append-only.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "legal"."seller_acceptances" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "document" VARCHAR(32) NOT NULL,
    "version_no" INTEGER NOT NULL,
    "page_version_id" UUID,
    "text_hash" TEXT NOT NULL,
    "accepted_at" TIMESTAMPTZ(6) NOT NULL,
    "correlation_id" TEXT NOT NULL,

    CONSTRAINT "seller_acceptances_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "seller_acceptances_market_id_seller_id_document_version_no_key" ON "legal"."seller_acceptances"("market_id", "seller_id", "document", "version_no");

-- Hand-written: scope and value checks. A new document widens the document check. The terms name
-- the published page version; the statement is kept in code and names none.
ALTER TABLE "legal"."seller_acceptances"
  ADD CONSTRAINT "seller_acceptances_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "seller_acceptances_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "seller_acceptances_document_check" CHECK ("document" IN ('seller-terms', 'licence-statement')),
  ADD CONSTRAINT "seller_acceptances_version_no_check" CHECK ("version_no" >= 1),
  ADD CONSTRAINT "seller_acceptances_page_version_check" CHECK (("document" = 'seller-terms') = ("page_version_id" IS NOT NULL)),
  ADD CONSTRAINT "seller_acceptances_text_hash_check" CHECK ("text_hash" ~ '^sha256:[0-9a-f]{64}$'),
  ADD CONSTRAINT "seller_acceptances_correlation_id_check" CHECK ("correlation_id" ~ '^[A-Za-z0-9._-]{8,128}$');

-- For every role: an acceptance is never changed, and the table is never emptied at once. A delete
-- has no trigger, only no grant: the purge of abandoned applications (PR 0.6b) gets it there. A
-- trigger function gets no grant (platform.md 10.2).
CREATE FUNCTION "legal"."reject_mutation"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'legal.%: % is not allowed', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END; $$;

CREATE TRIGGER "seller_acceptances_no_update" BEFORE UPDATE ON "legal"."seller_acceptances"
  FOR EACH ROW EXECUTE FUNCTION "legal"."reject_mutation"();
CREATE TRIGGER "seller_acceptances_no_truncate" BEFORE TRUNCATE ON "legal"."seller_acceptances"
  FOR EACH STATEMENT EXECUTE FUNCTION "legal"."reject_mutation"();

-- Grants (database-designer): docs/design/data/platform.md section 10.2; appended and read only.
GRANT SELECT, INSERT ON TABLE "legal"."seller_acceptances" TO "mondapac_app";
