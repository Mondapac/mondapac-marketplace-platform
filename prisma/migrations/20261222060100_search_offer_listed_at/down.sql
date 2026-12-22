-- Reverses 20261222060100_search_offer_listed_at.
DROP INDEX IF EXISTS "search"."offer_documents_market_id_listed_at_offer_id_idx";
ALTER TABLE "search"."offer_documents" DROP COLUMN "listed_at";
