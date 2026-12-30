---
title: Library of conditions and benefits
description: See what a plan can be made of, what works today and which plans use it.
reviewed: 2026-12-30
sidebar:
  order: 5
covers:
  - admin:/memberships/library
sources:
  - apps/admin/messages/en.json#memberships
  - apps/api/src/modules/memberships/domain/library/**
---

A plan is built from ready parts. This page lists all of them, with the numbers each one accepts and the plans that use it. You change nothing here.

- <i class="i-star"></i> **Where:** in the menu of the admin panel, open **Memberships**, then **Library**.
- <i class="i-users"></i> **Who can use it:** admins whose role has `memberships.plan.view`.

![The Library with the conditions, their settings, and whether each one is available](../../../../assets/admin/rest/library.webp)

## What works today

| Part | Kind | What it does |
| --- | --- | --- |
| **Spend** | Condition | The customer spent at least an amount in the last days |
| **Number of orders** | Condition | The customer made a number of orders, each from a lowest amount |
| **Seller assistant** | Benefit | Messages, files and features of the assistant in the seller panel |
| **Background removal** | Benefit | How many photos a month the photo studio cleans |

## What is planned

These parts show **Not available yet**. You may put them in a draft, but they do nothing, and a program with one of them cannot be turned on.

- **Conditions:** different stores, refund and cancellation rate, account age, customer group, area, health score, sales, business activity and store age.
- **Benefits:** commission rate, store size, free delivery, delivery discount, member day credit and coupons.

The Mondapac team adds new kinds of parts. An admin cannot make one here.

## Example

Omid wants a Gold level with coupons. The Library says that **Coupons** is **Not available yet**. So he keeps the coupons in the draft of Gold, and does not publish the level until the page says **Available**.
