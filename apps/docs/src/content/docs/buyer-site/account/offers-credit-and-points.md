---
title: Offers, coupons, credit and points
description: The discount parts of the buyer site, which switch opens each one, and why a discount did not come off.
reviewed: 2026-12-30
sidebar:
  order: 2
covers:
  - web:/offers
  - web:/account/rewards
  - web:/account/rewards/history
  - web:/account/credit
  - web:/account/club
  - web:/club
  - web:/account/invite
  - web:/invite/[token]
  - web:/invite/friend/[code]
sources:
  - apps/web/src/offers/**
  - apps/web/src/account/rewards/**
  - apps/web/src/account/club/**
  - apps/web/src/account/invite/**
  - apps/web/src/account/credit.tsx
  - docs/modules/promotions/notes.md
  - docs/modules/loyalty/notes.md
  - docs/modules/memberships/notes.md
---

Offers, coupons, store credit, points, the club and invites all meet on one page of the buyer: **Rewards**. Each has its own switch, and most are off at the start. A part that is off is simply not on the page.

- <i class="i-tag"></i> **Where on the site:** `/offers` for everybody, `/account/rewards` for a buyer.
- <i class="i-users"></i> **Who sees it:** everyone sees offers. The rest needs an account.

![The Rewards page with the coupons, the field for a code, Invite friends and the latest activity](../../../../assets/buyer/rewards.webp)

## What opens each part

| Part, and where the buyer sees it | What must be on |
| --- | --- |
| **Special prices**, at `/offers` and on product pages | Nothing. The seller sets the price |
| **Promotions, coupons, codes**, in the cart, at checkout and on **Rewards** | **Promotions** in [Promotion rules](/admin/settings/promotion-rules/) |
| **First order discount, free delivery paid by Mondapac**, in the cart and at checkout | Promotions, the tax adviser's answer, and a switch of its own in **Promotion rules** |
| **Store credit**, at `/account/credit` | The wallet is **Active** in [Customer wallet](/admin/settings/customer-wallet/) |
| **Paying with store credit**, at checkout | `wallet.spendAtCheckout.enabled` in the Market file. It is off |
| **Points**, on **Rewards**, product pages and in the cart | The [points program](/admin/marketing/points-program/) in the Market file, and the tax adviser's answer |
| **Mondapac Club**, at `/club` and `/account/club` | The buyer club in **Memberships**. Its benefits for buyers, such as free delivery, are planned and do not work yet. While it is off, both say "We cannot find that page" |
| **Invite friends**, at `/account/invite` | **Buyer referral** in **Marketing** |

## How discounts work together

1. A product gets only one discount of its own: the best one.
2. Offers for the whole order, of the store or of Mondapac, can come on top.
3. One code or coupon can be added for each order.
4. An offer that says "Not with other discounts" stands alone. The buyer gets whatever saves more.
5. The first order discount does not add to a code of Mondapac. The larger one counts.

All discounts together have an upper limit for each product. Store credit is not a discount: it is a way to pay.

## Why did the discount not come off?

| What the buyer sees | Why |
| --- | --- |
| "Add … more to use this code." | The order is too small |
| "This code takes nothing off this order." | It is for other products, or a better discount is already there |
| "It is in an order you have not paid for yet." | An unpaid order holds the coupon until it ends |
| "Use this code at checkout, on an order with a delivery fee." | It is for the delivery |
| No text at all, only "This code does not work." | The site gives no reason on purpose. Look the code up under **Promotions** or **Coupons** in the admin panel |

## Credit, points and refunds

- <i class="i-wallet"></i> Money comes back the way it was paid. Credit comes back as credit.
- <i class="i-star"></i> Points come only when the order can no longer be returned. A refund takes its share back.
- <i class="i-tag"></i> A buyer who keeps only some products of a "buy 2, get 1 free" gets back what was paid after the discount, not the full price.

## Example

Sara has a coupon for $5.00 and a code for 10%. Her cart is $80.00. She can use one: the code saves $8.00, so she takes that. The coupon stays in her account for the next time.
