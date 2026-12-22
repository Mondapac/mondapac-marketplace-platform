-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Showcases phase 1 ("New arrivals" source and the "Newest" order): when an Offer's document was
-- first written, i.e. since when it is listed on the storefront. Inserted with the row and never
-- updated (the application role holds no UPDATE on it): a re-index keeps it; a document that is
-- deleted (the Offer stopped being sellable) and written again starts anew. Existing rows take
-- their last write as the best known value.
ALTER TABLE "search"."offer_documents" ADD COLUMN "listed_at" TIMESTAMPTZ(6);
UPDATE "search"."offer_documents" SET "listed_at" = "indexed_at";
ALTER TABLE "search"."offer_documents" ALTER COLUMN "listed_at" SET NOT NULL;
-- A default (Mojtaba, PR 2021 review): during a rolling deploy an API instance still on the old
-- code inserts documents without the column; those rows are listed at their insert time. The new
-- code always sets it (the same read time as indexed_at).
ALTER TABLE "search"."offer_documents" ALTER COLUMN "listed_at" SET DEFAULT CURRENT_TIMESTAMP;

-- CreateIndex: newest first within a Market (ties by Offer id, so pages are stable).
CREATE INDEX "offer_documents_market_id_listed_at_offer_id_idx" ON "search"."offer_documents"("market_id", "listed_at" DESC, "offer_id");
