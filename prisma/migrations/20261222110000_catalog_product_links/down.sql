-- Reverses 20261222110000_catalog_product_links. Drops every picked product link; run it again to
-- start empty.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

DROP TABLE "catalog"."product_links";
