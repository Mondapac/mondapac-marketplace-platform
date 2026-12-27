# Notifications: mails of a seller's first days (seller sign-up PR 3.4)

Two account mails to the Seller Owner after the approval. They are not marketing mails: no consent,
no unsubscribe, no quiet hours. The approval mail itself (E4) stays in identity
(`identity.mail.seller-approved.*`); it lists the three next steps and says that an approved product
still waits for the seller to submit its offer.

- **Record:** the subscriber `notifications.record-approved-seller` on
  `identity.seller-access-approved.v1` inserts one row per seller in
  `notifications.seller_first_days` (ids and instants only). A repeated delivery changes nothing.
  A seller approved before this release, or in a Market without approval, has no row and gets
  neither mail.
- **First product live:** the subscriber `notifications.first-product-live-mail` on
  `catalog.offer-published.v1`. The mail is taken for one event before the send: a retry of that
  event sends again (at least once), any other product sends nothing, also one published at the same
  moment. A seller who may not sell now, or has no owner address, is skipped and the mail stays free
  for the next product. The product's line is left out when its name cannot be read. Accepted: a publication handled before
  the approval was recorded (a delayed delivery) sends nothing; the next product takes the mail.
- **No product after a week:** the job `notifications.seller-first-days` runs every hour per hosted
  Market and reads sellers approved 7 to 14 days ago. A seller with a product or an Offer, a draft
  included (`CATALOG_FACADE.sellersWithProducts`), gets no reminder, ever. A suspended seller is
  asked again while the window is open. The reminder is taken before the send, so it goes out at
  most once; the first failure ends the run and is not repeated.
- **Link:** the seller sign-in page of the Market (`identity.links.targets.seller['sign-in']`); Home
  then shows the "Get ready to sell" card. A Market without that page sends neither mail.
- **Content:** the mails `seller-first-product-live` and `seller-no-product-yet` ([mail-texts.md](mail-texts.md)), family
  `account`, English only. No subject or log line holds an address or a product name.

## The payout account is not finished (accounting PR 2.2)

The subscriber `notifications.payout-account-reminder-mail` on `payments.payout-account-reminder-requested.v1` sends one
mail to the Seller Owner because an admin asked. It uses no record of its own: payments keeps one reminder per seller and
day. The owner's address and the approval are read at the send; a seller who is no longer approved gets nothing. Closed for
buying is no reason to skip, because the seller may still be owed money. The mail names no amount, no bank or Stripe detail and no admin.

## Data

`notifications.seller_first_days`: key `(market_id, seller_id)`; `tenant_id`, `approved_at`,
`first_live_event_id` with `first_live_taken_at`, `reminder_taken_at`. Index `(market_id,
approved_at, seller_id)` for the due read and the purge. The application may SELECT, INSERT and
DELETE, and UPDATE only the three taken columns. Rows are deleted 365 days after the approval.

## Release

Migration first, then API and worker together. To go back: API and worker first, then `down.sql`.
Rolling back drops the record: a seller approved
before the rollback gets neither mail afterwards.

## Deferred (FE register)

- FE-20261225-seller-first-days-without-approval
- FE-20261225-seller-draft-only-reminder
