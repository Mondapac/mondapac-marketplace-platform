---
title: Law and tax rules
description: Change a number that a law or the tax adviser sets, from a day you choose, without a new release.
reviewed: 2026-12-31
covers:
  - admin:/settings/tax/rules
sources:
  - apps/admin/messages/en.json#law-rules
  - apps/admin/src/tax/law-rules-panel.tsx
  - apps/admin/src/tax/law-rule-dialogs.tsx
  - apps/admin/src/tax/law-rule-proposals.tsx
  - apps/api/src/modules/settings/domain/law-rules.ts
  - apps/api/src/platform/retention/retention-periods.ts
---

Some numbers are not ours to choose: a law or the tax adviser sets them. They stand together on one page. You change a number here, choose the day it starts, and the platform uses it from that day on.

- <i class="i-layout"></i> **Where:** in the menu of the admin panel, open **Settings**, then **Rules** under **Law & tax**.
- <i class="i-users"></i> **Who can use it:** Platform Administrators. Every change needs a reason and a two-step code. A role with **Law and tax rules: view** can read the page.

## The rules

| Rule | What it decides | Used today |
| --- | --- | --- |
| **Tax invoice limits** | From which order total a tax invoice is needed, and from which total it names the buyer | The second limit, once [invoices](/admin/accounting/invoices-of-an-order/) are switched on. The first one changes nothing: every sale gets an invoice |
| **First month of the tax year** | The month the tax year starts in | Shown in **Tax settings**. The tax reports are not built |
| **How long GST evidence is kept** | How many days we keep the files a seller sent as proof of a GST status, after the period they prove | Yes. Older files are deleted for good |
| **How long applications of sellers are kept** | How many months we keep the file of a seller who was never approved: one number for unfinished applications, one for rejected ones. Counted from the last work on it | Yes. After that the file, its product drafts, photos and certificates, and the account are deleted for good. A file whose GST answer an admin confirmed is kept |
| **How long the seller waiting list is kept** | How many months we keep the email address of a person who asked to hear when their area opens to sellers, counted from the day they confirmed it. It goes sooner when the area opens or the person leaves | Yes, once seller sign-up is open |
| **How long the email mark of a deleted account is kept** | How many days we remember, in a form nobody can read back, that an address had an account. It stops a second welcome reward | Yes, for accounts deleted from the start of the rule on |
| **How long sign-in records are kept** | How many days we keep when and from where an account signed in | Yes |
| **How long accounts without a verified email are kept** | How many days an account waits for its email to be verified | Yes. After that the account is deleted |
| **How long browsing history is kept** | How long we keep what a buyer looked at and searched: months for signed-in buyers, days for guests | Yes |
| **How long reports of a wrong diet label are kept** | How many years we keep what buyers reported about a diet label | Yes |
| **How long month end packages are kept** | How many years we keep the files of each [month end package](/admin/accounting/month-end/), counted from the day it was made | Yes. Older files are deleted for good; the figures on the page stay |
| **GST when Mondapac pays a discount** | Whether the seller's sale is taxed on the price before or after Mondapac's discount | Not yet for real orders. Discounts that Mondapac pays stay closed until the tax adviser has answered the last questions |
| **GST on commission** | Whether GST is added to the commission a seller pays, or is inside it | Off by default. It starts with the first order placed while Mondapac is registered for GST |
| **Commission returned after a refund** | Whether commission that a refund gives back gets a document of its own, or is taken off the seller's next commission invoice | Off by default, like [the invoices themselves](/admin/accounting/commission-invoices/) |
| **Sellers closed for buying over GST** | Whether buyers can buy from a seller whose GST status is not settled, and what a later difference with the business register does | Yes. It starts as "Buyers can buy". See [Sellers closed for buying](/admin/sellers/gst-status-and-buying/) |
| **GST in Mondapac's own costs** | Whether Mondapac claims back the GST in its courier invoices, and in the card and dispute fees | Only in the estimate of Mondapac's GST: on [Tax](/admin/analytics/tax/), on the Finance page and on the dashboard. It needs the topic about costs to be confirmed in [Adviser answers](/admin/settings/adviser-answers/) |
| **Earlier prices of discounts** | How far back we look, and on how many of those days the item must have sold at the earlier price before a shop may cross it out | Yes, on product pages, in search and on the lists of shops |
| **Marketing messages to buyers** | How many marketing emails and phone notifications together one buyer gets, within how many days, and the hours in which none leaves | Yes. Emails about an order or an account do not count |
| **Notice before points get worse** | How many days before a worse points program starts, buyers are told | Yes, when a program is published |
| **Notice before a plan gets worse** | How many days after you publish it a worse membership plan of buyers or sellers may start | Yes, when a plan is published. Nothing tells the members automatically yet, so tell them yourself |
| **Warning near the GST registration limit** | From which sales a seller without GST registration is told that the limit is near, and how we count | Yes, on the seller's **Dashboard**. Mondapac's own income on the page [Tax](/admin/analytics/tax/) is measured against the same limit |
| **Sellers accept new Seller terms** | Whether sellers are asked to accept a new version of the Seller terms, in how many days, and whether their sales stop after that | Not yet: the starting value asks nobody. See [New Seller terms](/admin/sellers/new-seller-terms/) |
| **Sellers without a payout account** | Whether sellers with paid orders and no payout account are reminded, after how many days their sales stop, and when a person reviews the case | Not yet: the starting value does nothing. See [Sellers without a payout account](/admin/sellers/sellers-without-a-payout-account/) |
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

## GST on commission

A sale is $100.00 before GST, the commission is 15% and GST is 10%.

| Choice | The seller pays | Mondapac keeps |
| --- | --- | --- |
| **Added to the commission** (the starting value: the tax adviser's answer) | $15.00 commission and $1.50 GST, $16.50 in all | $15.00 |
| **Inside the commission** | $15.00 in all, with $1.36 GST in it | $13.64 |

It is the same for a seller who is not registered for GST. When a reward lowers the commission, the GST is counted on the lower commission. Each commission in the ledger is rounded by itself.

GST on commission is off by default. An order gets it only when all three are true at the moment it is placed:

- Mondapac's own status is **Registered**, on the page [Tax settings](/admin/settings/tax-settings/).
- **Mondapac's own GST registration** is confirmed in [Adviser answers](/admin/settings/adviser-answers/).
- **GST on commission** is confirmed there too.

The rate is **Tax on Mondapac's commission** on the page **Tax rates**. An order placed without GST on its commission never gets it later. A refund gives back the GST together with the commission.

## Commission returned after a refund

A seller has the tax invoice for its commission, and then a customer is refunded. The commission on that sale goes back to the seller. This rule decides which document says so.

| Value | Starting value | What it does |
| --- | --- | --- |
| **Its own adjustment note** or **Taken off the next invoice** | **Its own adjustment note** | A note for each refund about a minute later, or a row on the seller's next invoice |
| **Longest wait** | 28 days | Only for the second choice: a refund that is on no invoice after these days gets its own note. From 7 to 90 days |

The adviser has not answered yet which one the law prefers, or how long a seller may wait. The starting values are the careful ones. A change needs 72 hours of notice and counts for every refund that has no document yet. Notes and invoices already issued stay as they are.

## GST in Mondapac's own costs

A courier sends an invoice of $110.00 with $10.00 GST in it.

| Choice | GST to pay | Cost on the page Tax |
| --- | --- | --- |
| **Claimed back** (the starting value: the tax adviser's answer) | $10.00 lower | $100.00 |
| **Not claimed back** | Stays the same | $110.00 |

Courier invoices and card fees have a choice each. A change counts for costs dated on or after the day it starts, and a cost from before keeps its choice. It may start at once, because it changes only an estimate: no order, payout or invoice.

## Warning near the GST registration limit

A business usually has to register for GST when its sales in 12 months, without GST, are $75,000 or more. A seller who is not registered, or whose GST status we do not know, sees a notice on the **Dashboard** before that. This rule has four values:

| Value | Starting value | What it does |
| --- | --- | --- |
| **Registration limit** | $75,000 | The sales in 12 months, without GST, from which a business usually has to register |
| **Warn from** | 80% | The notice starts at this share of the limit, so at $60,000 |
| **Refunds and cancelled orders** | **Not taken off the sales** | **Taken off the sales** counts what is left after them, so the notice comes later. It counts for Mondapac's own income too |
| **Days used to estimate the next 12 months** | 90 days | We work out the next 12 months from the sales of these days |

The notice shows when the last 12 months **or** the next 12 months at the same pace reach the share. The tax adviser asked for both. The adviser has not answered yet how to count refunds and how to look ahead, so the starting values are the careful ones: they warn earlier.

We count only sales on Mondapac. The notice is information for the seller, it closes nothing, and there is no list of the sellers who have it. What the seller sees is on the page [The warning near the GST limit](/seller/accounting/gst-registration-limit/).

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
| Keeps any record for a shorter time | 30 days after you decide it |
| Raises a tax invoice limit | 3 days after you decide it |
| Changes the GST when Mondapac pays a discount | 3 days after you decide it |
| Changes how GST on commission is worked out | 3 days after you decide it |
| Changes what happens to commission that a refund gives back | 3 days after you decide it |
| Can close more stores for buying over GST | 3 days after you decide it |
| Lets more earlier prices show: fewer days sold at the price, or another number of days looked back | 3 days after you decide it |
| Allows more marketing messages, counts them over fewer days, or makes any quiet hour not quiet | 3 days after you decide it |
| Gives fewer days of notice for points or plans | 3 days after you decide it |
| Changes the warning near the GST registration limit | 3 days after you decide it |
| Asks sellers to accept new Seller terms where nobody was asked, stops sales where nothing stopped, or gives fewer days to accept | 3 days after you decide it |
| Reminds sellers without a payout account where nothing was done, stops sales where nothing stopped, or gives fewer days | 3 days after you decide it |
| Starts to email buyers about new Terms of use, or gives them fewer days of notice | 3 days after you decide it |
| Anything else | At once |

If the day you chose is too early, the window offers the first possible day. The admins who can change rules get a notice, so that somebody can stop a mistake in time.

## Shorter or longer: what to look at

A shorter time deletes records for good. The window tells you how many of the records there now it deletes on its first day. It counts up to 10,000. If it cannot count them in time, it says so: ask a developer before you go on.

Before a longer time, check the **Privacy** page. If it says how long this is kept, change it first, and start the longer time after it.

## Legal hold

A court, an authority or a dispute can need records that the platform would soon delete. Put them on legal hold: their clean-up stops, whatever the rule says. A hold covers all records of that kind, not one person or one case.

1. Under **Legal hold**, turn on the switch of the records. A window opens. The switch changes only after you confirm.
2. Write a reason, for example the number of the case. Do not write personal details.
3. Select **Put on hold** and enter your two-step code.

To end it, turn the switch off, write a reason and enter your code. The clean-up starts again 30 days later. Until then the switch says **Ending** and nothing is deleted. To keep the hold, turn the switch on and confirm. The other admins who can change rules get a notice of each decision. Every decision stays in the list below the switches.

A hold on GST evidence also keeps the applications of sellers that have such files, because deleting the application would delete the files too.

A hold does not stop what a person asks for. If a buyer deletes their account, their details are still deleted.

## Cancel a change

Open the menu of the change in the list **Changes** and select **Cancel change…**. This works until one minute before the start. If two changes of one rule are waiting, cancel the later one first. If cancelling takes something away, such as a longer time to keep files, it needs the same notice as in the table above. The admins get a notice of that too. After the start you cannot cancel it: schedule another change. A wrong choice for the GST of a discount or of the commission then stays for at least 3 days, and the orders of those days keep it.

## When a second admin is required

If **Second admin required** is on in **Tax settings**, one admin sends the change and another approves it. You fill in the same window, and its last button is **Send for approval**. It asks for no code, because nothing changes yet. The change then stands under **Waiting for approval**, at the top of this page, and the admins who can change rules get a notice.

1. The other admin selects **Approve**. The window shows what the change does now, and how many records it deletes.
2. They select **Approve** in the window and enter their own two-step code. Only then is the change scheduled.

The waiting time in the table above counts from the approval. If the approval comes too late for the day that was chosen, **Approve** is gone: withdraw the change and make it again with a later day. Any admin who can change rules can select **Withdraw**. A rule has one waiting change at a time.

This also covers the end of a legal hold, and cancelling a change when that takes something away. One admin can always put records on legal hold.

## Example

A new law raises the total from which an invoice names the buyer from $1,000 to $1,500, starting on 1 July. In May you select **Change** beside **Tax invoice limits**, write 1500 in **Buyer named from** and choose 1 July. You check the change, write "New limit in the GST law" and enter your code. Until 30 June the page shows $1,000 as in force and $1,500 as the next change. On 1 July it changes by itself.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "Another admin changed this setting" | Somebody scheduled a change while your window was open | Select **Show it as it is now** and enter the change again |
| **Not readable** in the column **In force** | The stored rule is damaged. Nothing uses it, and its clean-up deletes nothing | Schedule a change of that rule with the right values, and tell a developer |
| "A second admin is required now, so you cannot decide this alone" | **Second admin required** was turned on while your window was open | Select **Show it as it is now**, make the change again and send it for approval |
| "You or the admin who prepared this do not count yet" | An admin counts 3 days after getting the role, and only with two-step codes switched on | Wait, or ask another Platform Administrator |
