---
title: Order address retention
description: Delete the delivery addresses of old orders for good, after a number of months.
reviewed: 2026-12-30
offByDefault:
  switch: Delete delivery addresses
  where: Settings, Order address retention
  before:
    - The number of months is longer than the time for complaints and disputed payments
covers:
  - admin:/settings/ship-to-retention
sources:
  - apps/admin/messages/en.json#ship-to-retention
  - apps/admin/src/ship-to-retention/**
---

An old order does not need the address of the buyer any more. This setting deletes it after some months, so less private data is kept.

- <i class="i-lock"></i> **Where:** open **Settings**, then **Order address retention** under **Privacy & data**.
- <i class="i-users"></i> **Who can use it:** to see it, the role needs `ordering.ship-to-retention.view`. To change it, it needs `ordering.ship-to-retention.manage` and a two-step code.

## What is deleted

A job runs every day. It deletes the delivery address, the phone number and the note of the buyer from orders that were completed at least the chosen number of months ago. Completed means delivered, cancelled, refunded in full, or shipped but never delivered. An order that still waits to be shipped is never touched. The items, the amounts and the invoices stay.

## Turn it on

1. Turn on **Delete delivery addresses**.
2. Enter the **Months after the order is completed**.
3. Save, read the window, and select **Save and delete permanently** and enter your two-step code.

**A deleted address cannot be brought back, for anybody.** Choose a number of months that is longer than the time in which buyers complain or dispute a payment. Ask the lawyer first if you are not sure.

## Example

The setting is 24 months. An order was delivered on 5 March 2026. On 5 March 2028 its address disappears from the order page and from the tools of support. The order itself, with its products and its invoice, is still there.
