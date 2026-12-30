# Notifications: a change of the commission (commission settings PR 2, ADR-0077)

`commission-payouts` decides and announces a change of the Market's commission; this module tells people.

- **What is announced** comes from `COMMISSION_ANNOUNCEMENTS_FACADE`: `scheduled` for something worse for sellers,
  `cancelled` when a change they were told of is cancelled, `started` for something better. The job
  `notifications.commission-change-notices` (every 15 minutes, per Market) reads it, so a lost event loses nobody.
- **Who:** approved sellers, by pages from `APPROVED_SELLERS` of `sellers`. The general rate goes only to sellers without
  a rate of their own; the terms for exclusive customers go to all.
- **The dispute deadline** (`dispute-lead-days`, PR 4) is told in the panel only, once a new value holds, to all approved sellers:
  `seller.dispute-deadline-changed` with `change` (`earlier` or `later`) and the day. It never carries the number of days, from which a
  seller could work out the bank's date. Its cancellation is not told, because nobody heard of the change.
- **Payout terms** (PR 3), of the Market or of one seller: `seller.payout-setting-changed` with the setting, both numbers and the day.
  A change of the Market's value goes only to sellers without a value of their own for that setting; a change for one seller only
  to that seller. Mails: `notifications.seller-payout-terms-change` and `-kept`, for something worse and for its cancellation.
- **One seller's own rate** (PR 5): the notice and the mails of the general rate, with what this seller pays before and after, only to that
  seller.
- **One category** (PR 8): `seller.category-commission-changed` with the category's names, and the rate before and after, to approved sellers
  without a rate of their own now and at the start, also when they sell nothing in it today. Mails: `notifications.seller-category-commission-change` and `-kept`. A name longer
  than 160 characters keeps its end in the panel.
- **Moved products:** `seller.moved-products-commission-changed` with how many, the new category, the rate before and after, and the day, only to the
  seller whose products were moved to a category with a higher commission. Mails: `notifications.seller-moved-products-commission-change` and `-kept`.
  A lower commission is not told. When another move takes its place, only that one is told.
- **General rate while categories differ:** its mail says "(different in some categories)" after the rates. When a seller's own rate
  begins or ends at the same general number, the panel says that the commission changes in some categories.
- **Panel notice:** `seller.commission-rate-changed` and `seller.exclusive-commission-changed`, listed to members who hold
  `commission-payouts.earnings.view`. The reason of the admin is in no notice and no mail.
- **Mail** for `scheduled` and `cancelled` only, to the owner: `notifications.seller-commission-rate-change`,
  `-rate-kept`, `notifications.seller-exclusive-commission-change`, `-commission-kept`.
- **Once each:** a row of `notifications.commission_change_notices` per Market, version, moment and seller is written with
  the panel notice. `sent_at` closes it after the mail; a mail that fails is tried again.
- **Admins:** `admin.commission-change` for every admin who holds `commission-payouts.market-commission.manage`, when a
  change is scheduled, cancelled or in force. It can be made urgent in Admin alerts.
- **Admins, for one seller:** `admin.seller-setting-change` for every admin who holds `commission-payouts.payout-terms.edit`, when a
  change is scheduled or cancelled. It opens the seller's page. `admin.seller-rate-change` is the same for a seller's own rate and
  `commission-payouts.commission-rate.edit`.
- **Replaced changes:** a cancellation is not told once a newer change that is worse for sellers waits, or a newer change is
  in force: "the commission stays 15%" would contradict it.
- **New sellers:** a seller approved within 7 days after a better value started is told of it too ("It was 15%"). Accepted: it
  is true for the Market, and costs a notice in the panel only.
- **Failed mails:** a run in which mails failed and none left logs `mail.none-sent`; five refusals in a row end the run.
