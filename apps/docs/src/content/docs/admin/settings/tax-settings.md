---
title: Tax settings and Mondapac's GST registration
description: See what tax still needs before real sales, and record from which day Mondapac is registered for GST.
reviewed: 2026-12-27
covers:
  - admin:/settings/tax
sources:
  - apps/admin/messages/en.json#tax-settings
  - apps/admin/src/tax/settings-panel.tsx
  - apps/admin/src/tax/own-registration-section.tsx
  - apps/api/src/modules/tax/domain/own-registration.ts
---

This page shows what is still open before real sales, and holds the settings that tax follows. It is also where you record whether Mondapac itself is registered for GST.

- <i class="i-sliders"></i> **Where:** in the menu of the admin panel, open **Settings**, then **Tax settings** under **Law & tax**.
- <i class="i-users"></i> **Who can use it:** Platform Administrators. To record or withdraw a status, or to change a protected setting, you also need two-step verification.

## Before real sales

Each row is one check: **Done**, **Needs you**, or **Not known** when it could not be read. The button of the row opens the place where you settle it. The list is not complete yet, so "done" on every row does not mean that tax is ready.

## Mondapac's GST registration

This is about Mondapac's own registration, not a seller's.

| Status | Meaning |
| --- | --- |
| **Unknown** | No status is recorded. This is where every Market starts. It is not the same as not registered |
| **Registered** | The tax office has registered Mondapac for GST from a day on |
| **Not registered** | Mondapac is known not to be registered |

Each new order keeps the status of the moment it was placed. A later change never touches it.

While the status is **Unknown**, no real payout is sent to sellers. Payouts in test mode go on. GST on Mondapac's commission is off by default and also waits for the status: see below. The GST on delivery is the same in all three statuses.

### GST on commission

From the first day of a **Registered** status, the commission of each new order gets GST, when **Mondapac's own GST registration** and **GST on commission** are both confirmed in [Adviser answers](/admin/settings/adviser-answers/). Sellers then receive less: with 15% commission on a sale of $100.00, $16.50 instead of $15.00 is taken. They are not told by the platform, so write to them before the first day. How the GST is worked out is a rule: see [Law and tax rules](/admin/settings/law-and-tax-rules/).

Orders placed before the first day, or before both answers are confirmed, never get it.

### Record a status

1. Select **Enter the status**, or **Enter a change** when there is one already.
2. Choose **Registered** or **Not registered**, and the **First day**. The day can be in the past, or up to a year ahead. It starts at midnight on the clock of the Market.
3. Select **Continue**. The status is **Prepared**. Nothing has changed yet.
4. Read what changes. If the day is in the past, you see how many paid orders were placed since. They are counted again each time, and they keep the status they have.
5. Write the **Reason**, select **Record status** and enter your two-step code.

You can close the window after step 3. The prepared status stays on the page until you select **Record** or **Discard**. There is one prepared status at a time.

If **Second admin required** is on, another admin has to do step 5.

### Correct or withdraw a status

A recorded status is never edited.

- **Correct** replaces it with the right status or day. The old one stays under the earlier records.
- **Withdraw** ends the last one. The status before it holds again, or the status is **Unknown**. You cannot withdraw while a second admin is required, because this has no step for another admin.

### Example

The tax office writes on 8 January that Mondapac is registered from 15 January. On 10 January you enter **Registered** with 15 January as the first day, and record it. Until 15 January the page still says **Unknown**, with the day the first status starts, and real payouts still wait. An order placed on 14 January keeps **Unknown**. An order placed on 15 January just after midnight is placed while Mondapac is registered.

## Settings

| Setting | What it does |
| --- | --- |
| **Seller warning threshold** | The yearly sales at which a seller must register for GST. No warning is sent yet |
| **Warn from (%)** | The share of the threshold at which the warning starts |
| **Report period** | Month or quarter, for the tax reports. The reports are not built yet |
| **Tax invoice limits** | Set by law, so they are only shown |

Change a setting and select **Save changes**.

## Protected settings

**Second admin required** and **Time to settle a GST difference** are changed one at a time, with a reason and a two-step code. While a second admin is required, one admin prepares a tax change and another approves it.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "The status before or after it says the same" | Two days in a row cannot say the same | Choose the other status, or correct the one that is there |
| "Choose a day after the first day of the status before it" | A correction must stay between the days beside it | Choose a later day, or correct the earlier status first |
| "A change is prepared already" | Another admin prepared one | Record it or discard it first |
| "Tax is not available right now" | The orders could not be counted, or tax could not be read. Nothing was saved | Try again shortly |
