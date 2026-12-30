---
title: Plans and overrides
description: All plans in one list, and the sellers who get more or less than their plan for a time.
reviewed: 2026-12-30
sidebar:
  order: 3
covers:
  - admin:/memberships/plans
  - admin:/settings/membership-plans
sources:
  - apps/admin/messages/en.json#memberships
  - apps/admin/src/memberships/overrides-section.tsx
  - apps/admin/src/memberships/seller-card.tsx
---

This page lists every plan under its program. Below the plans are the open overrides: single sellers who get something else than their plan gives, until a set day.

- <i class="i-star"></i> **Where:** in the menu of the admin panel, open **Memberships**, then **Plans**.
- <i class="i-users"></i> **Who can use it:** to see it, the role needs `memberships.plan.view`. To change a seller's plan or give an override, it needs `memberships.plan.manage` and a two-step code.

![The Plans page with the plans of each program](../../../../assets/admin/rest/plans.webp)

## Read the list

- **Draft** means that the plan has changes that are not live.
- **Rank** decides when a member has more than one way into plans. The plan with the higher rank wins.
- **Default** is the plan for everyone who has no other plan.

Select a plan to [change and publish it](/admin/memberships/plan/).

## Change the plan of one seller

1. Open the seller and find the card **Membership**.
2. Select **Change plan**, choose the plan and enter the reason.
3. Confirm with your two-step code.

The seller gets what the new plan gives on the next request. The reason is kept with the change.

## Give one seller something else for a time

An override replaces one benefit of the plan until its last day. You can give one for the **Seller assistant** or for the **Photo studio**.

1. Open the seller and find the card **Membership**.
2. Select **Give seller assistant override** or **Give photo studio override**.
3. Enter the numbers, the last day and the reason. The override ends at 23:59 on that day.
4. Save, and enter your two-step code.

A seller can have one open override of each kind. To give another, end the open one first.

**End now** on this page ends an override at once. It needs no two-step code, because the seller only goes back to the plan.

## Example

A new shop on Starter has a paper list of 300 products. Omid gives it a seller assistant override until 31 July with more files a month, and the reason "Help with the first price lists". On 1 August the shop is back on what Starter gives, and nobody has to remember it.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "This seller already has an open override. End it first." | One is still open | End it here, then give the new one |
| "The seller is already on this plan." | Nothing would change | Choose another plan |
| "Someone changed this while you were editing." | Two admins had the same seller open | Check the values that are shown now and save again |
