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
| **Earlier prices of discounts** | How far back we look, and on how many of those days the item must have sold at the earlier price before a shop may cross it out | Yes, on product pages, in search and on the lists of shops |
| **Marketing messages to buyers** | How many marketing emails and phone notifications together one buyer gets, within how many days, and the hours in which none leaves | Yes. Emails about an order or an account do not count |
| **Notice before points get worse** | How many days before a worse points program starts, buyers are told | Yes, when a program is published |
| **Notice before a plan gets worse** | How many days after you publish it a worse membership plan of buyers or sellers may start | Yes, when a plan is published. Nothing tells the members automatically yet, so tell them yourself |
| **Sellers accept new Seller terms** | Whether sellers are asked to accept a new version of the Seller terms, in how many days, and whether their sales stop after that | Not yet: the starting value asks nobody. See [New Seller terms](/admin/sellers/new-seller-terms/) |
| **Tell buyers about new Terms of use** | Whether buyers get an email about a new version of the Terms of use, and how many days before it applies | Not yet: the starting value tells nobody. See [New Terms of use](/admin/customers/new-terms-of-use/) |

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

## Change a rule

1. Select **Change** in the row of the rule.
2. Write the new values or make your choice. Choose a day, or **As soon as I confirm it**.
3. Select **Check change**. You see the old and the new value, the start and what the change does. Nothing is saved yet.
4. Write a reason, for example the law or the letter of the adviser. Select **Schedule**, or **Change now** when it starts at once.
5. Enter your two-step code. It works only for the change you just saw.

A change starts at 00:00 in the time of the market. What was decided before that moment stays as it was. For example, a points program that buyers were already told about keeps its start, also when you change the days of notice.

The most marketing messages are 1 or 2. The platform remembers the last two messages of each buyer, so it cannot count more. A new rule for earlier prices shows on the site within about a minute of its start.

## When a change has to wait

| The change | It can start |
| --- | --- |
| Keeps GST evidence for a shorter time | 30 days after you decide it |
| Raises a tax invoice limit | 3 days after you decide it |
| Changes the GST when Mondapac pays a discount | 3 days after you decide it |
| Lets more earlier prices show: fewer days sold at the price, or another number of days looked back | 3 days after you decide it |
| Allows more marketing messages, counts them over fewer days, or makes any quiet hour not quiet | 3 days after you decide it |
| Gives fewer days of notice for points or plans | 3 days after you decide it |
| Asks sellers to accept new Seller terms where nobody was asked, stops sales where nothing stopped, or gives fewer days to accept | 3 days after you decide it |
| Starts to email buyers about new Terms of use, or gives them fewer days of notice | 3 days after you decide it |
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
