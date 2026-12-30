---
title: customers
description: Addresses, groups, notes and account deletion of buyers, and the customer pages of both panels.
reviewed: 2026-12-30
covers:
  - module:customers
sources:
  - apps/api/src/modules/customers/contracts/customers-read.facade.ts
  - apps/api/src/modules/customers/domain/account-deletion-request.ts
---

`identity` knows that a buyer can sign in. `customers` knows the person as a customer: addresses, the groups they are in, what they bought in total, and the wish to leave.

## Main ideas

- <i class="i-map-pin"></i> **Address book.** Everything a buyer typed is encrypted. An admin sees it only after pressing **Show full address…** and confirming, and that is written to the audit log.
- <i class="i-list-checks"></i> **Read models.** Copies made for fast lists: one row for each customer, and one for each pair of customer and store. They follow events and are compared with the source once a day.
- <i class="i-users"></i> **Group.** A list an admin keeps by hand, or a rule such as "ordered in the last 30 days". A discount can be for one group.
- <i class="i-trash"></i> **Deletion request.** Pending, executing, then completed. The buyer can take it back only while it is pending. This is off by default, see **Settings › Account deletion**.
- <i class="i-link"></i> **Invite link of a store.** A buyer who signs up through it belongs to that store's customers.

## What talks to it

- The buyer's [own account](/api/reference/customers/site/), the [admin panel](/api/reference/customers/admin/) and the [seller panel](/api/reference/customers/seller/).
- Checkout asks for one delivery address. `promotions` asks whether the buyer is in a group.
- The customer page of the admin panel is put together here from ten other modules. Each part is asked for only when its tab opens, and each needs its own permission.

A store sees only its own customers, and only what it needs for its orders. It never gets an email address.

## Work in the background

A job carries out the deletions whose waiting time is over. It asks each module in turn to forget the person. Orders stay, because the law asks for them, but without the name.

## Example

Sara asks to delete her account. The request keeps the waiting time that is in force today, and the panel shows the date. After it the job claims the request, signs Sara out everywhere, destroys her encryption key, asks the other modules to forget her, and deletes the address book and the food preferences. From that moment her encrypted data in the live database is unreadable. Backups made before that still hold her key until they are deleted, so old backups are deleted by a rule.

## When you change it

- When a module starts to keep personal data of a buyer, it must also be able to forget it. Add it to the deletion, with a test.
- A new column of the customer list comes from an event **and** from the daily comparison. Else old customers never get it.
- A rule of a group must be explainable to an admin in one line.

## If something goes wrong

| You see | Look at |
| --- | --- |
| A new buyer is not in the list | The worker. The list follows events |
| Totals differ from the orders | They are repaired by the daily job. If it comes back, an event is missed |
| A buyer cannot ask for deletion | It is off in this Market, or there is an open order, a refund on its way or store credit |
| A deletion stays in executing | The log of the job. It is safe to run again, and does so by itself |
