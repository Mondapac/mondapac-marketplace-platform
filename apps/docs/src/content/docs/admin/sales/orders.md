---
title: Orders
description: Find an order by its stage, its deadline or its problem, and see what has to happen next.
reviewed: 2026-12-30
sidebar:
  order: 1
covers:
  - admin:/orders
sources:
  - apps/admin/messages/en.json#orders.group
  - apps/admin/messages/en.json#orders.tab-title
  - apps/admin/messages/en.json#orders.next-step
  - apps/admin/messages/en.json#orders.row-actions
---

Every order of the market, whichever store sells it. Use this list to answer a buyer who calls, and to find the orders that are stuck before the buyer calls.

- <i class="i-receipt"></i> **Where:** in the menu, under **Sales**, select **Orders**.
- <i class="i-users"></i> **Who can use it:** admins who can see orders. Names and emails of buyers show only to roles that can see customers.

![The Orders list with the groups Needs action, In progress, Closed and All, and for each order the stores and their progress](../../../../assets/admin/daily/orders.webp)

One order can hold goods from several stores. Each store has its own **part** of the order, with its own progress. That is why a row can show two labels, such as "Kedron Family Butchers: Shipped" and "Taringa Fresh Produce: To prepare".

## Start with Needs action

At the top you choose a group. Inside a group you choose a view.

| View | What it holds | What you do |
| --- | --- | --- |
| <i class="i-clock"></i> **Awaiting acceptance** | Paid, but the store has not said yes yet | Call the store before the deadline. After it, the platform cancels that part and gives the money back |
| <i class="i-store"></i> **Pickup waiting** | Ready at the counter, the buyer has not come yet | Nothing at first. After the time in **Next deadline** the platform cancels and refunds it |
| <i class="i-package"></i> **Courier problems** | A delivery failed, was cancelled, or found no courier | Open the order. See [One order](/admin/sales/order-details/) |
| <i class="i-wallet"></i> **Cost over cap** | The courier costs much more than the buyer paid | Look at the cost. Nothing failed, and the buyer pays nothing more |

To call a store, open the order and select the name of the store. On its page, open **Business details** and select **Show details** to see the phone number. This is recorded. If your role cannot see it, ask a colleague who works with sellers.

**In progress** holds orders that go their normal way: **Awaiting payment**, **To prepare**, **Ready** and **Shipped**. **Closed** holds **Delivered**, **Cancelled** and **Refunded**.

An order can stand in more than one view, because its parts can be at different stages. So the numbers do not add up to **All**.

## Read a row

- <i class="i-clock"></i> **Next deadline** says who must act and until when: **Seller to answer** or **Buyer to collect**.
- <i class="i-check"></i> **Next step** says what the order waits for, for example "Seller is preparing" or "Check the delivery".
- <i class="i-wallet"></i> **Payment** says where the money is. **Authorised** means the bank has set the money aside. **Captured** means it was taken.

**Next step** and **Payment** are not shown at first. Select **Columns** and choose them.

The <i class="i-more-horizontal"></i> menu at the end of a row copies the order number, opens the order confirmation, or takes you to the right place on the page of the order: the notes, the refund or the window to cancel it.

## Find one order

Type the order number, a part of the buyer's name, or the whole email address of the buyer in the search box. If the buyer does not know the number, set **Filter**, **Placed** to a period such as **Yesterday** or **Last 7 days**. How filters, saved tabs and files work is in [Work with lists](/admin/get-started/lists/).

## Example

On Friday at 2 pm the view **Awaiting acceptance** holds three orders. One has the deadline 2:30 pm. You open the order, find the store's name, and call Taringa Fresh Produce. Their tablet had no internet. They accept the order at 2:10 pm, and the buyer never knows.

## If something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| A buyer paid, but the order says **Awaiting payment** | The payment did not finish, or the message from the bank is late | Reload after a minute. Then look at **Payment** on the order |
| Buyer names are missing | Your role cannot see customers | Search by order number, or ask for the permission |
| "This search can't be run. Change the text or the filters, or clear them." | A filter does not fit the search | Select **Clear all** and begin again |
| "Page numbers stop at the first … orders." | The list is too long for page numbers | Add a filter, for example the month |
