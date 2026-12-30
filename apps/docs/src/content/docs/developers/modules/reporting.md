---
title: reporting
description: The numbers behind Analytics, Net revenue, tax reports and the month end.
reviewed: 2026-12-30
covers:
  - module:reporting
sources:
  - apps/api/src/modules/reporting/contracts/permissions.ts
  - apps/api/src/modules/reporting/contracts/reporting-kpi.facade.ts
---

`reporting` copies facts from the other modules into tables that are quick to add up. It answers "how much did we sell in May, by category", without slowing the store down. It is never the truth: the truth is where the fact was born.

## Main ideas

- <i class="i-receipt"></i> **Fact.** One paid seller order, one refund, one fee, one ride. It has its day in the time zone of the Market.
- <i class="i-calendar"></i> **Daily row.** The sum of the facts of one day. When a late fact arrives, the day is counted again.
- <i class="i-chart"></i> **Net revenue.** What is left for Mondapac of one order: commission and delivery, less fees, rewards and costs.
- <i class="i-file"></i> **Month end package.** A file with all figures of a month for the accountant. A second one for the same month is a new version, and the first one stays.

## What talks to it

- The [admin panel](/api/reference/reporting/admin/) under **Analytics** and **Accounting**, and the [seller panel](/api/reference/reporting/seller/) under **Performance**.
- It hears `ordering`, `payments`, `commission-payouts`, `promotions`, `shipping` and `wallet`.

## Work in the background

Three kinds of jobs: fill in old days after a new kind of fact was added, compare the last days with the source each night, and take a picture of things that have no event, such as carts that were left.

## Example

An order of $50.00 is paid on 1 June at 08:00 in Brisbane. In UTC it is still 31 May, but the fact belongs to 1 June. On 4 July $10.00 is refunded. June still shows $50.00, and July shows −$10.00. The page explains this, because an accountant expects it so.

## When you change it

- A new number needs its words first: what is in it, with or without tax, on which day.
- Write the filling of old days together with the listener, or the chart starts in the middle.
- An export may not hold more than the person may see on the page.

## If something goes wrong

| You see | Look at |
| --- | --- |
| Today is empty | The worker. Facts come from events |
| A report differs from the ledger | Wait for the nightly comparison, then look at **Money checks** |
