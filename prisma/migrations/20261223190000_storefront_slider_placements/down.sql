-- Reverses 20261223190000_storefront_slider_placements.
-- Nothing is lost: the pages keep their slider modules, and the next write of a page rebuilds its rows.
SET lock_timeout = '5s';
DROP TABLE "storefront"."slider_placements";
