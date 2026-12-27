-- Reverses 20261225190410_reporting_seller_tax_facts_seller_index. One statement, alone in its file: DROP
-- INDEX CONCURRENTLY cannot run inside a transaction block, so there is no SET lock_timeout here.
DROP INDEX CONCURRENTLY "reporting"."seller_tax_facts_market_id_seller_id_seller_day_idx";
