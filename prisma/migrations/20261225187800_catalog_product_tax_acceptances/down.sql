-- Reverses 20261225187800_catalog_product_tax_acceptances. Drops every accepted tax difference with
-- its history: those products show as different again. No product changes.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

DROP TABLE "catalog"."product_tax_acceptances";
