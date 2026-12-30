---
title: Tax rates
description: Prepare a new version of the tax rates, schedule it for a day, and try an amount.
reviewed: 2026-12-30
covers:
  - admin:/settings/tax/rates
sources:
  - apps/admin/messages/en.json#tax
  - apps/admin/src/tax/**
---

This page holds the tax rates of the Market. Rates come in versions, and each version starts on a day. An order keeps the tax it was given when it was placed.

- <i class="i-receipt"></i> **Where:** open **Settings**, then **Tax rates** under **Law & tax**.
- <i class="i-users"></i> **Who can use it:** to see it, the role needs `tax.strategy.view`. To change it, it needs `tax.strategy.manage` and a two-step code.

![The Tax rates page with the versions, their status and their start](../../../../assets/admin/rest/tax-rates.webp)

**Built-in rates** count until the first version starts.

## Change the rates

1. Ask the tax adviser first. A wrong rate stands on every new order.
2. Select **New version**. It is filled with the rates in force.
3. Change the rates: one for each tax category, one for **Delivery**, one for **Tax on Mondapac's commission**, and one for **Goods in no tax category**.
4. Under **Start**, choose **On a day**. Choose **As soon as I schedule it** only to correct a mistake.
5. Select **Save draft**. A draft charges nothing.
6. Open the menu of the row, select **Schedule…**, read what changes, write the reason and enter your two-step code.

A version that is in force cannot be edited. You can cancel a scheduled one until one minute before it starts. A version that started at once cannot be cancelled. To correct it, schedule another one.

Which tax category a product has is not set here. See [Correct the tax of a product](/admin/catalog/correct-tax/).

## Try an amount

**Try an amount** calculates the tax of an example with the rates of a version. It saves nothing. Use it to compare with what the adviser says.

## Example

The government changes the rate for one group of goods from 1 July. In May, Omid makes a new version with that rate and the start day 1 July. He tries $11.00 and sees the tax he expects. He schedules it. An order from 30 June keeps the old tax, also when it is delivered on 2 July. An order from 1 July has the new one.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "Enter a rate from 0 to 50, with up to 2 decimals." | The number is not a rate | Correct it |
| "Choose a day after today." | A version starts at 00:00 of a later day | Choose another day |
| "This version has changed" | It started, or another admin changed it | Look at the list as it is now |
