---
title: See the state of your accounting on one page
description: What needs you today, the money owed to sellers, the next payout run, and the money owed to customers.
reviewed: 2026-12-30
covers:
  - admin:/accounting
sources:
  - apps/admin/messages/en.json#accounting
  - apps/admin/src/accounting/overview.tsx
  - apps/admin/src/accounting/needs-you.tsx
  - apps/api/src/modules/commission-payouts/domain/owed-to-sellers.ts
---

Start here to see whether the money side of the marketplace is in order. The page answers four questions: what waits for you, how much we owe sellers, whether the next payout run is covered, and how much we owe customers.

- <i class="i-lock"></i> **Where:** in the menu of the admin panel, under **Accounting**, select **Overview**.
- <i class="i-users"></i> **Who can use it:** admins who can open at least one of **Payouts**, **Held money**, **Disputes**, **Money checks** or **Store credit**. You see only the parts your role can read, see [Who sees what](#who-sees-what).

## Needs you today

A short list of the money work that waits: payouts to approve, disputes that need a reply, open money differences, failed payouts, Stripe events that were not applied, store credit requests, restricted seller accounts and active payout holds. The most urgent is on top. The link at the end of a line opens the list with those cases.

**Nothing needs you right now.** means that every count was read and is zero. If a count could not be read, its line stays and says **Couldn't load**.

## Money owed to sellers

The heading has the total. It is the sum of five amounts, and each amount of money is counted in only one of them:

| Amount | What it is |
| --- | --- |
| **Ready** | Goes out in each seller's next payout. This includes money we owe for an order that was already paid out, for example after a dispute was won back |
| **In the waiting time** | Paid orders that are not delivered, or still in the waiting time before payout |
| **In payouts not sent yet** | Payouts already made that wait for approval or are being sent |
| **Held** | Money stopped by a hold. Opens [Held money](/admin/accounting/held-money/) on **Held** |
| **Blocked** | Money that is due but could not be paid by the last payout run. Opens **Held money** on **Blocked** |

What a seller owes Mondapac is taken off that seller's own money first. Two lines under the amounts show only when there is something to say:

- **Some sellers still owe us …** This is not taken off the total, because it does not lower what we owe the other sellers.
- **We also owe sellers … on orders that are already paid out but on hold.** It goes out in the first payout after the hold is released. It is not in the total.

The amounts are counted again at most once a minute. The time under them says when.

## Next payout run

The heading has the date and time of the next run, in your time zone.

- **Needed** is an estimate: the money ready for this run, and approved payouts that are not sent. Payouts that wait for approval are not counted. The run works out each payout again before it sends money.
- **Available in Stripe** and **On the way in Stripe** come from our last automatic check of the Stripe balance, about every 15 minutes. Opening the page does not start a new check. A balance older than 30 minutes is not shown.

| Message | What it means |
| --- | --- |
| **Not enough money in Stripe for the next run** | The run is within 24 hours and the balance is too low. Payouts that are not covered wait for the next run with enough money |
| **Stripe has … less than the next run needs** | The same, but the run is more than 24 hours away |
| **We can't tell if there is enough money in Stripe for the next run** | The run is within 24 hours and there is no fresh balance. If the message stays, tell the technical team |

**Not planned yet** means that no seller has a payout ahead.

## Customers

- **Store credit we owe** is all store credit that customers hold and have not spent. It opens [Store credit](/admin/accounting/store-credit/).
- **Open disputes** is the money in disputes that are not decided yet, with their number. **Open disputes list** opens [Disputes](/admin/accounting/disputes/).

## Who sees what

| Part | Permission |
| --- | --- |
| **Needs you today** | Any of the permissions of the page. Each line needs the permission of its list |
| **Money owed to sellers** | `commission-payouts.settlement.view` |
| **Next payout run** | `commission-payouts.payout.view` and `commission-payouts.settlement.view` |
| **Store credit we owe** | `wallet.credit.view` |
| **Open disputes** | `commission-payouts.dispute.view` |

## If a part does not load

The part says so and has a **Try again** button; the other parts still work. No amount is shown as $0.00 because of a fault: $0.00 always means zero.
