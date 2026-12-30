---
title: Coupons
description: Make codes for many customers, give a coupon to one customer, and approve coupons above a limit.
reviewed: 2026-12-30
sidebar:
  order: 3
covers:
  - admin:/coupons
sources:
  - apps/admin/messages/en.json#coupons
  - apps/admin/src/coupons/coupons-view.tsx
  - apps/admin/src/coupons/give-coupon-dialog.tsx
  - apps/admin/src/coupons/pending-coupons.tsx
---

A coupon lets a customer use a promotion. The promotion holds the discount, the dates and the budget. The coupon is the code or the right to use it. This page shows all of them in one list.

- <i class="i-tag"></i> **Where:** in the menu of the admin panel, open **Marketing**, then **Coupons**.
- <i class="i-users"></i> **Who can use it:** see [Who can do what](#who-can-do-what).

![The Coupons list with the status of each coupon, who can use it, its uses and its cost so far](../../../../assets/admin/rest/coupons.webp)

## The four kinds

| Kind | Who can use it | Example |
| --- | --- | --- |
| **Public code** | Anyone who types it | SPRING15 on a poster |
| **Set of codes** | Whoever has one of the codes | 500 printed cards, each with its own code |
| **Group code** | Only customers of one customer group | A code for the cooks of a cooking class |
| **Personal** | Only one customer's account | An apology for a late order |

## Make a code

1. Select **New coupons**.
2. Choose **One code for many customers** or **Many different codes**. For a group code, choose **One code for many customers** and then one customer group in the form.
3. Fill in the promotion form and select **Create promotion**. See [Create a promotion](/admin/marketing/promotion-new/).
4. For many different codes, open the **Codes** tab of the promotion and generate them.

To stop a public code, pause its promotion.

## Give a coupon to one customer

First you need a promotion with many different codes. For an apology coupon, that promotion must also give a fixed amount.

1. Select **Give to a customer** and choose the customer.
2. Choose why: **As a gift**, or **To say sorry for an order**.
3. For an apology, choose the order and what went wrong.
4. Choose the promotion and enter the amount. For a gift you can leave the amount empty to give the full value.
5. Read the line under the amount. It says whether the coupon stays within your limits.
6. Select **Give coupon**, **Give apology coupon** or, above a limit, **Send for approval**.

Within the limits the customer has the coupon at once. No other account can use it. The note is for admins only. You cannot give a coupon to your own customer account.

The same button is on the page of the customer, in the card **Coupons**.

## Approve a coupon above a limit

A coupon above a limit waits in a box at the top of the list, and the customer has nothing yet. The row says which limit was passed: for one order, for one customer in a month, or for the admin in a month.

1. Select **Approve…** or **Decline…** in the row.
2. To approve, confirm and enter your two-step code. The customer gets the coupon at once.
3. To decline, choose a reason. The customer gets no coupon and is not told.

You cannot decide on a coupon you asked for. The limits are on [Promotion rules](/admin/settings/promotion-rules/#coupons).

## Cancel a customer's coupon

Open the **Actions** menu of the row, select **Cancel coupon…** and confirm. The customer can no longer use it. An order that already has it keeps the discount. A cancelled coupon cannot be brought back.

To cancel several, tick them and choose **Bulk action**, then **Cancel coupons…**. Ticked codes are left out, because a code is stopped through its promotion.

## Who can do what

| To do this | The role needs |
| --- | --- |
| Open the page and export | `promotions.promotion.view` |
| Make codes, give gifts, cancel coupons | `promotions.promotion.manage` |
| Give an apology coupon | `promotions.apology-coupon.give` |
| Approve an apology coupon | `promotions.apology-coupon.approve` |
| Approve a gift coupon | `promotions.gift-coupon.approve`, and the permission to see customers |

You cannot approve your own request. Only a Platform Administrator who has had the role for 3 days can approve, and the person who asked must also have had their role for 3 days.

## Example

Aisha's order arrived two hours late. Tom opens **Give to a customer**, chooses Aisha, **To say sorry for an order**, the order, **Late delivery**, and an amount of $10. The window says **Within your limits**. Tom selects **Give apology coupon**, and Aisha can use $10 on the next order.

Had Tom entered an amount above the limit for one order, the button would say **Send for approval**, and Aisha would get the coupon only after a second admin approved it.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "No promotion to give a coupon from" | There is no promotion with many different codes | Make one with **New coupons**, then come back |
| "Coupons for real orders cannot be given until the GST ruling is in." | The tax adviser's answer is not recorded | Wait for the answer. A coupon in test mode takes no money off, so do not send one to say sorry |
| "This is your own customer account." | Nobody gives a coupon to themselves | Ask another admin |
| "This order is not paid." | An apology needs a paid order | Choose another order |
| "The connection failed. Try again" | The answer did not arrive | Try again. The same coupon is never given twice |
