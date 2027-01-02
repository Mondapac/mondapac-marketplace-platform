---
title: Delivery costs
description: See what delivery earned or cost Mondapac in a period, and what took the money.
reviewed: 2027-01-01
covers:
  - admin:/analytics/delivery-costs
sources:
  - apps/admin/messages/en.json#delivery-costs.report
  - apps/admin/messages/en.json#analytics.costs-to-check
  - apps/admin/src/analytics/costs-to-check.tsx
---

Buyers pay Mondapac for delivery, and Mondapac pays the couriers. The **Delivery costs** page under **Analytics** shows what is left, or what is lost, and why.

- <i class="i-chart"></i> **Where:** in the menu of the admin panel, open **Analytics**, then **Delivery costs**.
- <i class="i-users"></i> **Who can use it:** admins who may see the delivery cost report. The links to single deliveries also need permission to see orders and delivery costs.

## Read the result

| Card | Meaning |
| --- | --- |
| **Delivery result** | What buyers paid less what couriers cost. Below zero, delivery cost Mondapac money |
| **Buyers paid** | Delivery prices, less free delivery and less delivery money refunded |
| **Courier cost** | The price of the booked courier with its fees |
| **Free delivery** | What Mondapac paid so that the buyer did not have to |

Amounts include GST, so the result is a margin before tax, not profit.

A delivery counts on the day its order was paid. A later refund or fee goes back to that day, so a past day can change.

## Find out why

1. Read **Where the result comes from**. It starts with the margin on the courier price. Every row under it takes money off or adds some, for example **Free delivery** or **Courier fees**.
2. Under **Breakdown**, choose **Courier**, **State**, **Method** or **Store** to see where the cost is highest.
3. Read **Free delivery by reason** to see whether the free delivery amount or an offer caused it.
4. Look at **Biggest losses**: the ten deliveries that cost the most, with the reason.

Select a number of deliveries, a day in the chart or a loss to open those deliveries.

## Estimates and invoices

A courier cost is an estimate until a courier invoice confirms it. The estimate is what the courier says it charged, and its quote while it has said nothing. **Courier price changed** shows how far the couriers' prices moved away from their quotes. **Invoice differences and credits** shows what an invoice changed after that, and money that couriers gave back. The note above the cards says how many are confirmed. Charges you dispute stand as **Billed, not counted**.

Deliveries that wait for a courier, or whose cost is unknown, are in no amount. The line **Not in the result** counts them.

**Higher courier costs to check now** counts open deliveries at this moment, whatever the period.

## Example

In May, buyers paid $4,200 for delivery and the couriers cost $4,650. The result is -$450. **Where the result comes from** shows a margin of $380, **Free delivery** -$690 and **Courier fees** -$140. So delivery itself earned money, and free delivery took it. Sara looks at the free delivery amount in [Promotion rules](/admin/settings/promotion-rules/#set-free-delivery).

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| **Older deliveries are still being added** | The report reads older orders | Trust the days after the date it names |
| A past month has another result than last week | A refund, a fee or an invoice came later | Nothing. This is how the report works |
