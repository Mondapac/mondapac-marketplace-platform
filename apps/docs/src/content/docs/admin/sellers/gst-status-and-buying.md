---
title: Sellers closed for buying
description: See which sellers buyers cannot buy from because their GST status is not settled, and open them again.
reviewed: 2026-12-30
sources:
  - apps/admin/messages/en.json#sellers.tax
  - apps/admin/messages/en.json#tax-settings.readiness
  - apps/admin/src/sellers/tax-registration-card.tsx
  - apps/admin/src/sellers/tax-report.tsx
  - apps/admin/src/tax/readiness-section.tsx
  - apps/api/src/modules/sellers/domain/buying-gate.ts
offByDefault:
  switch: The rule that closes a store for buying
  where: Settings, Rules, Sellers closed for buying over GST. It starts as "Buyers can buy".
  before:
    - The tax adviser has confirmed how sellers who are not registered for GST may sell (topic unregistered-sellers)
    - "Settings, Tax settings: you have checked the sellers counted in the row Sellers closed for buying"
    - The market has a register lookup. Without it, an admin confirms every seller with evidence
    - The words of the seller's notice are approved, and sellers also get it by email
---

The tax on an order follows the GST status of its seller. When nobody has checked that status, the tax may be wrong. This rule therefore keeps buyers from buying until the status is **settled**: the business register shows the same answer, or an admin has confirmed it with evidence. The seller stays approved.

- <i class="i-layout"></i> **Where:** open **Sellers**, select a seller, open **Business details** and go to **GST**. The number of all sellers is in **Settings**, **Tax settings**, under **Before real sales**.
- <i class="i-users"></i> **Who can use it:** Platform Administrators. Changing a GST status also needs a two-step code.

![The GST part of a seller's page. The seller is not registered, so buyers cannot buy from it](../../../../assets/admin/gst-closed-for-buying.webp)

## When a seller is closed

| Reason on the page | What opens the store |
| --- | --- |
| "There is no GST answer yet." | Select **Record status**, with evidence from the seller |
| "The GST answer was never matched with the register or confirmed with evidence." | **Check ABN now**, or **Confirm with evidence**. Only if the seller is registered for GST |
| "The seller is not registered for GST, and the tax adviser has not confirmed yet how such sellers may sell." | The adviser's answer, for all such sellers at once |

## When the register shows something else later

A status that was settled can differ from the register at a later check. The platform checks every month, and [GST checks](/admin/sellers/gst-checks/) lists the sellers that differ. This is only a warning: the difference **does not stop buyers**, also after the date on the page has passed. It works the same while the rule is off.

- <i class="i-layout"></i> **You see** "The business register gives a different answer" in **GST**, with the date by which it should be settled. Select **Change status**, **Fix** or **Confirm with evidence**. If you record that the seller is not registered for GST, its store closes for buying while the rule is on.
- <i class="i-users"></i> **The seller gets** one email, and sees a warning on its **Dashboard** until the status is settled.
- <i class="i-clipboard"></i> **The number of days** is in **Tax settings**, **Time to settle a GST difference**. A date already given does not move.

Whether such a difference only warns or closes the store at the date is set in the rule, under **When the register shows something else later**. It starts as **Only warn the seller**, the lawyer's answer. Australia has no register lookup yet, so no difference is found there for now.

Two kinds of store stay closed while the rule is on, whatever the register shows: one whose status was never settled, and one that is not registered for GST. The sellers of these stores see that reason instead of the warning. While the rule is off, they get the warning too if the register differs.

The seller can also tell us about a change itself. **GST** then says "The seller sent a GST report". See [GST checks](/admin/sellers/gst-checks/).

## What the rule stops

- <i class="i-store"></i> **Stops:** finding the seller's products, adding them to a cart, and checkout.
- <i class="i-clipboard"></i> **Goes on:** the orders the seller has, its payouts, its new products and their review.

Checkout follows a change at once. The lists on the site follow within about five minutes. A store that closes and opens again within those minutes can stay out of the lists for up to six hours.

Buyers never see the reason. The seller sees it on its **Dashboard**, with what to send. See [Your GST status and buying](/seller/accounting/gst-status/).

## While the rule is off

Nothing closes. Sellers see only the warning about a different answer in the register. The page of a seller that would close says "The rule that closes a store for buying is off in this market" and what the rule would do. In **Tax settings**, the row **Sellers closed for buying** says how many stores would close. It is a number: open a seller to see its reason. It stays open, also when the number is 0, because real sales need the rule. 

## Turn the rule on or off

1. Open **Settings**, then **Rules** under **Law & tax**. Select **Change** in the row **Sellers closed for buying over GST**.
2. Choose **Buyers can't buy**. Leave the second choice on **Only warn the seller**: before you choose **Stop buying after the date**, the Seller terms must change, because they promise that sales stay open.
3. Choose a day at least 3 days ahead and select **Check change**. You see how many approved sellers buyers could not buy from if it started today.
4. Write a reason, select **Schedule** and enter your two-step code. If a second admin is needed, send it for approval instead. Tell those sellers before the day comes.

To turn the rule off, choose **Buyers can buy**. This can start at once. The other admins get a notice of every change. See [Law and tax rules](/admin/settings/law-and-tax-rules/).

## Example

Mina's store is approved, and she is registered for GST. The register could not be reached on the day she applied, so nobody has checked her answer. With the rule on, buyers cannot buy from her. This market has a register lookup.

1. You open her page and go to **GST**. It says "Buyers can't buy from this seller".
2. You select **Check ABN now**. The register shows "Registered for GST".
3. The status says **Matches the register**, and the red message disappears. Her products are back in the lists after a few minutes.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| **Check ABN now** is not there | This market has no register lookup | Select **Confirm with evidence**, or **Record status** when there is no answer |
| "The register couldn't be reached." | The register does not answer now | Try later, or confirm with evidence |
| You confirmed the status and buyers still cannot buy | The store may be closed for another reason, such as a suspension | Look at the state of the seller at the top of its page |
