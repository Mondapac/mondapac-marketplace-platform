---
title: Law and tax rules
description: Change a number that a law or the tax adviser sets, from a day you choose, without a new release.
reviewed: 2026-12-27
covers:
  - admin:/settings/tax/rules
sources:
  - apps/admin/messages/en.json#law-rules
  - apps/admin/src/tax/law-rules-panel.tsx
  - apps/admin/src/tax/law-rule-dialogs.tsx
  - apps/api/src/modules/settings/domain/law-rules.ts
---

Some numbers are not ours to choose: a law or the tax adviser sets them. They stand together on one page. You change a number here, choose the day it starts, and the platform uses it from that day on.

- <i class="i-layout"></i> **Where:** in the menu of the admin panel, open **Settings**, then **Rules** under **Law & tax**.
- <i class="i-users"></i> **Who can use it:** Platform Administrators. Every change needs a reason and a two-step code. A role with **Law and tax rules: view** can read the page.

## The rules

| Rule | What it decides | Used today |
| --- | --- | --- |
| **Tax invoice limits** | From which order total a tax invoice is needed, and from which total it names the buyer | Not yet. Tax invoices are not built |
| **First month of the tax year** | The month the tax year starts in | Shown in **Tax settings**. The tax reports are not built |
| **How long GST evidence is kept** | How many days we keep the files a seller sent as proof of a GST status, after the period they prove | Yes. Older files are deleted for good |
| **GST when Mondapac pays a discount** | Whether the seller's sale is taxed on the price before or after Mondapac's discount | Not yet for real orders. Discounts that Mondapac pays stay closed until the tax adviser has answered the last questions |
| **Warning near the GST registration limit** | From which sales a seller without GST registration is told that the limit is near, and how we count | Yes, on the seller's **Dashboard** |

**Starting value** means that nobody has changed the rule yet. Tax rates are on the page **Tax rates**, under **Law & tax**. Commission is not a rule of law, so it is not here.

## GST when Mondapac pays a discount

An item costs $33.00 with GST in the price. Mondapac pays a discount of $8.00, so the buyer pays $25.00.

| Choice | GST on the sale |
| --- | --- |
| **On the price before Mondapac's discount** (the starting value: the tax adviser's answer) | $3.00 |
| **On the price after Mondapac's discount** | $2.27 |

The same goes for coupons bought with points, and for Mondapac's part of a shared discount. Where prices include GST, the buyer pays the same either way. In a market that adds tax on top of the price, the total of the buyer changes too. A discount that the seller pays always lowers the GST.

With the first choice the seller has more GST to pay. Change it only on written tax advice. The adviser has not answered yet for free delivery that Mondapac pays and for cashback, and this rule does not decide them: the GST of a delivery is counted on what the buyer pays for it.

Every order keeps the choice it was placed under, also when it is refunded later.

## Warning near the GST registration limit

A business usually has to register for GST when its sales in 12 months, without GST, are $75,000 or more. A seller who is not registered, or whose GST status we do not know, sees a notice on the **Dashboard** before that. This rule has four values:

| Value | Starting value | What it does |
| --- | --- | --- |
| **Registration limit** | $75,000 | The sales in 12 months, without GST, from which a business usually has to register |
| **Warn from** | 80% | The notice starts at this share of the limit, so at $60,000 |
| **Refunds and cancelled orders** | **Not taken off the sales** | **Taken off the sales** counts what is left after them, so the notice comes later |
| **Days used to estimate the next 12 months** | 90 days | We work out the next 12 months from the sales of these days |

The notice shows when the last 12 months **or** the next 12 months at the same pace reach the share. The tax adviser asked for both. The adviser has not answered yet how to count refunds and how to look ahead, so the starting values are the careful ones: they warn earlier.

We count only sales on Mondapac. The notice is information for the seller, it closes nothing, and there is no list of the sellers who have it. What the seller sees is on the page [The warning near the GST limit](/seller/accounting/gst-registration-limit/).

## Change a rule

1. Select **Change** in the row of the rule.
2. Write the new values or make your choice. Choose a day, or **As soon as I confirm it**.
3. Select **Check change**. You see the old and the new value, the start and what the change does. Nothing is saved yet.
4. Write a reason, for example the law or the letter of the adviser. Select **Schedule**, or **Change now** when it starts at once.
5. Enter your two-step code. It works only for the change you just saw.

A change starts at 00:00 in the time of the market. What was decided before that moment stays as it was.

## When a change has to wait

| The change | It can start |
| --- | --- |
| Keeps GST evidence for a shorter time | 30 days after you decide it |
| Raises a tax invoice limit | 3 days after you decide it |
| Changes the GST when Mondapac pays a discount | 3 days after you decide it |
| Changes the warning near the GST registration limit | 3 days after you decide it |
| Anything else | At once |

If the day you chose is too early, the window offers the first possible day. The admins who can change rules get a notice, so that somebody can stop a mistake in time.

## Cancel a change

Open the menu of the change in the list **Changes** and select **Cancel change…**. This works until one minute before the start. If two changes of one rule are waiting, cancel the later one first. If cancelling takes something away, such as a longer time to keep files, it needs the same notice as in the table above. The admins get a notice of that too. After the start you cannot cancel it: schedule another change. A wrong choice for the GST of a discount then stays for at least 3 days, and the orders of those days keep it.

## Example

A new law raises the total from which an invoice names the buyer from $1,000 to $1,500, starting on 1 July. In May you select **Change** beside **Tax invoice limits**, write 1500 in **Buyer named from** and choose 1 July. You check the change, write "New limit in the GST law" and enter your code. Until 30 June the page shows $1,000 as in force and $1,500 as the next change. On 1 July it changes by itself.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "Another admin changed this setting" | Somebody scheduled a change while your window was open | Select **Show it as it is now** and enter the change again |
| **Not readable** in the column **In force** | The stored rule is damaged. Nothing uses it, and no file is deleted | Schedule a change of that rule with the right values, and tell a developer |
| "While that is on, rules cannot be changed" | **Second admin required** is on in **Tax settings**, and this page has no step for a second admin | Turn it off there, with the second admin |
