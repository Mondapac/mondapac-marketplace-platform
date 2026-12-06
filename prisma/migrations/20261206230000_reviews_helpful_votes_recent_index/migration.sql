-- Reviews v2 phase 5b: the "your review was marked helpful" notice. Once a day notifications asks
-- reviews which published reviews got a helpful vote in the last days (reviews.list-recently-helpful).
-- The only index of helpful_votes by time leads with the voter, so that read would scan the Market's
-- votes. This index serves it by Market and vote time. Built with the table's lock as the other
-- reviews indexes are: the table is small, and the build is bounded by the statement timeout.

SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateIndex
CREATE INDEX "helpful_votes_market_id_created_at_idx" ON "reviews"."helpful_votes"("market_id", "created_at");
