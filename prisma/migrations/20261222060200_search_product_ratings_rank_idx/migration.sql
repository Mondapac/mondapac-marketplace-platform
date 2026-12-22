-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Showcases phase 1 ("Top rated" source; Mojtaba, PR 2021 review): the best rated products of a
-- Market in rank order, read with a LIMIT, without sorting the whole Market's ratings.
CREATE INDEX "product_ratings_market_id_bayes_times_1000_rating_count_pro_idx" ON "search"."product_ratings"("market_id", "bayes_times_1000" DESC, "rating_count" DESC, "product_id");
