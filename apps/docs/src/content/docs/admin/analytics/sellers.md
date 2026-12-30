---
title: Sellers
description: See how many sellers sell, who sells the most, and where new sellers stop on their way.
reviewed: 2026-12-30
covers:
  - admin:/analytics/sellers
sources:
  - apps/admin/messages/en.json#analytics.sellers
  - apps/admin/messages/en.json#dashboard.kpis.sellers
  - apps/admin/src/analytics/sellers.tsx
  - apps/admin/src/analytics/seller-sign-ups.tsx
---

The **Sellers** page under **Analytics** shows how many of your sellers really sell, and how far new ones get.

- <i class="i-chart"></i> **Where:** in the menu of the admin panel, open **Analytics**, then **Sellers**.
- <i class="i-users"></i> **Who can use it:** admins who may see sellers, orders or the sales figures. Each card shows only what your role can open.

![Seller analytics: sellers with orders, sales per seller, approved sellers, sellers at risk and the top sellers](../../../../assets/admin/rest/analytics-sellers.webp)

## The cards

| Card | What it shows | Follows the period |
| --- | --- | --- |
| **Sellers with orders** | Sellers with at least one paid order | Yes |
| **GMV per seller** | GMV is the value of the goods sold. Here it is divided by the sellers with orders, not by all sellers | Yes |
| **Approved sellers** | Sellers who may sell | No, it is now |
| **Sellers at risk** | Sellers whose latest health score needs a look. The score says how well a shop serves its buyers | No, it is now |
| **Top sellers** | Stores by goods sold, with on-time shipping and refunds | Yes |
| **Sellers by status** | How many are approved, suspended and so on. Sellers who wait for a first decision are not in it | No, it is now |
| **Seller sign-ups** | How far new sellers got | Those who started in the period, as they stand now |

## Read the sign-ups

**Seller sign-ups** starts with everybody who asked for a sign-up code in the period. Each step below counts those who also finished all steps before it: the email, the business, the store, the address, sending the application, the approval, the first product and the first sale.

The step with the biggest drop is the one to improve. The time beside a step is a median: half of the sellers were faster, half were slower.

Sellers you invited are not in it, and neither are people whose email already had a seller account.

## Example

In March 40 sellers asked for a code, 34 confirmed the email, 30 completed **Your business** and 14 completed **Your store**. Most stop at the store. The team calls three of them and learns that they had no logo ready.

## Why a number is missing

| What you see | Why |
| --- | --- |
| No shares or times in **Seller sign-ups** | Fewer than 5 sellers. One person must not be recognised |
| **No seller had a paid order in this period.** | There is nothing to divide |
| Sign-ups of last year are not there | The report counts from the day it was added |
