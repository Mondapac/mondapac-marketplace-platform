# Notifications: "Your review was marked helpful" notice (reviews v2 phase 5b, PR 2)

An in-account notice that tells a buyer their review helped other shoppers. No email, so no
marketing consent is involved; the buyer reads it on `/account/notifications` with the other
review notices (kind `customer.review-helpful`, params `reviewId`, `productId`, `count`).

- **Read reviews first:** the job `notifications.review-helpful-notices` runs once a day per hosted
  Market and calls `notifications.send-review-helpful-notices` (rule `system`). It asks reviews,
  through `REVIEWS_FACADE.recentlyHelpfulReviews` (`reviews.list-recently-helpful`, rule `system`),
  for the published reviews with an author that got a helpful vote in the last 8 days, with the
  author's account and the helpful count now, in pages of 500 (at most 10 pages a run; the rest
  wait for the next day). Reviews answers an empty page unless its stored status is `on`.
- **Only when it grew, at most weekly:** `notifications.review_helpful_notices` keeps one row per
  review (market, review id, the count last told, when). A buyer is told when there is no row, or
  when the count is higher than the row's and the row is at least 7 days old. The row is moved
  in the same unit as the notice is written, with a guarded update, so overlapping runs tell once.
  The row holds no account, name or voter; the author is read from reviews on every run, so an
  erased author ("Former customer") is never told.
- **Sentiment:** every review with a new vote counts alike, whatever its stars (ACCC: nudges never
  depend on what the buyer wrote).
- **Indexes:** `reviews.helpful_votes (market_id, created_at)` for the 8-day window
  (migration `20261206230000`); the record table is migration `20261206230100` (grants: the API
  reads, inserts and updates only `notified_count` and `notified_at`).
