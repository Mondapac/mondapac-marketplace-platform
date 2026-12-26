# Notifications: "How was your order?" email (reviews v2 phase 5, PR 2)

A marketing mail that asks a buyer to rate the seller and review what they bought. It goes through
`sendMarketingMail` (personalization 1b), so consent, sender, contact and the one-click unsubscribe
are the same as for every marketing mail. Owner decision 2026-12-06: only buyers who agreed to
marketing email get it (no separate opt-out list).

- **Record:** the subscriber `notifications.review-request` on `ordering.seller-order-delivered.v1`
  runs `notifications.record-review-request` (rule `system`). It reads the buyer and the delivery
  instant from ordering's `deliveredSellerOrderFacts` and inserts one row per seller order in
  `notifications.review_requests` (ids and instants only). Nothing is kept while the mail is `off`,
  or, in `test` mode, for a buyer who is not a test account. A seller order without facts (placed
  before tax was recorded) is skipped. A repeated delivery changes nothing.
- **When:** the job `notifications.review-requests` runs every hour per hosted Market. Stage 1 goes
  to a delivery 48 to 120 hours old; stage 2 to one 168 to 240 hours old. A stage missed in its
  window is not sent late; a delivery older than 10 days gets nothing more.
- **Ask reviews first:** right before the send, `reviews.view-seller-order-review-state` (rule
  `system`, through `REVIEWS_FACADE.sellerOrderReviewState`) answers one word: `open`, `reviewed`
  (the buyer rated the seller order or reviewed a product of it, not deleted) or `closed` (reviews
  not `on` for everyone, the emergency stop, or the review window past). Only `open` is mailed. The
  Market's Pickup and refunded-order rules are not applied yet (FE register).
- **At most once:** the stage is taken (its column set) before the send, also when reviews answer
  `reviewed` or `closed`. Overlapping runs send once; a failed send is not repeated. The first
  failure (reviews, legal, identity or the transport) ends the run. Rows are deleted 30 days after
  the delivery, in every mode.
- **Limits:** quiet hours, an identified sender and the most marketing messages
  (docs/modules/notifications/marketing-mail-limits.md). In quiet hours no stage is taken.
- **Content:** templates `review-request-first` and `review-request-second` (family `marketing`, pill topic `order`, "Your order"):
  the link to the buyer's reviews page (`notifications.reviewRequests.reviewsPage`, sign-in needed),
  opened on this seller order's form (`?order=<sellerOrderId>`, phase 5b; a pointer, not a token)
  and nothing else: no product, seller, price or name. English, or the buyer's Published language.
- **Switch:** `notifications.reviewRequests.mode` in `config/markets/<CODE>.json`: `off`, `test`
  (only `testAccountIds`) or `live`. AU ships in `test` with no test account, so it mails nobody.
  The reviews page origin must be listed in `mailLayout.linkOrigins` (checked at start-up, now also
  for the nested page URLs of `cartReminders` and `reviewRequests`).

## Data

`notifications.review_requests`: key `(market_id, seller_order_id)`; `account_id`, `delivered_at`,
`created_at`, `first_taken_at`, `second_taken_at`. Index `(market_id, delivered_at,
seller_order_id)` for the due read and the purge. The application may SELECT, INSERT and DELETE,
and UPDATE only the two taken columns. Migration `20261206200000_notifications_review_requests`.

## Deferred (FE register)

- FE-20261206-notifications-review-request-pickup-refund-rules
- FE-20261206-notifications-review-request-admin-section
- FE-20261206-notifications-review-request-local-day
