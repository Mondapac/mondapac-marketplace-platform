# Notifications: a change of the commission (commission settings PR 2, ADR-0077)

`commission-payouts` decides and announces a change of the Market's commission; this module tells people.

- **What is announced** comes from `COMMISSION_ANNOUNCEMENTS_FACADE`: `scheduled` for something worse for sellers,
  `cancelled` when a change they were told of is cancelled, `started` for something better. The job
  `notifications.commission-change-notices` (every 15 minutes, per Market) reads it, so a lost event loses nobody.
- **Who:** approved sellers, by pages from `APPROVED_SELLERS` of `sellers`. The general rate goes only to sellers without
  a rate of their own; the terms for exclusive customers go to all.
- **Panel notice:** `seller.commission-rate-changed` and `seller.exclusive-commission-changed`, listed to members who hold
  `commission-payouts.earnings.view`. The reason of the admin is in no notice and no mail.
- **Mail** for `scheduled` and `cancelled` only, to the owner: `notifications.seller-commission-rate-change`,
  `-rate-kept`, `notifications.seller-exclusive-commission-change`, `-commission-kept`.
- **Once each:** a row of `notifications.commission_change_notices` per Market, version, moment and seller is written with
  the panel notice. `sent_at` closes it after the mail; a mail that fails is tried again.
- **Admins:** `admin.commission-change` for every other admin who holds `commission-payouts.market-commission.manage`, when a
  change is scheduled, cancelled or in force. It can be made urgent in Admin alerts.
