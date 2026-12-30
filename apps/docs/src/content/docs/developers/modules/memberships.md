---
title: memberships
description: Programs and plans for sellers and buyers, and what each plan gives.
reviewed: 2026-12-30
covers:
  - module:memberships
sources:
  - apps/api/src/modules/memberships/domain/plans.ts
  - apps/api/src/modules/memberships/domain/programs.ts
  - apps/api/src/modules/memberships/contracts/memberships.facade.ts
---

`memberships` answers one question: **what does this person's plan give them?** It takes no payment. Today an admin puts a store on a plan, and buyers reach a level by what they order.

## Main ideas

- <i class="i-layout"></i> **Program.** A group of plans for one audience: buyers or sellers. It is off, on or retired. Turning it off never takes away what a member has.
- <i class="i-star"></i> **Plan.** A place in a program, such as Starter, Pro and Business for sellers.
- <i class="i-file"></i> **Version.** What the plan gives. A published version never changes. A change is a new version, so you can always see what a member had on a day.
- <i class="i-key"></i> **Entitlement.** One thing a plan gives, such as the seller assistant or a number of photo cutouts a month.
- <i class="i-clock"></i> **Override.** An admin gives one store something until a date, whatever its plan.

## What talks to it

- The [admin panel](/api/reference/memberships/admin/): **Programs**, **Plans**, **Library** and **Members**.
- The [buyer's own page](/api/reference/memberships/site/) of the club.
- Other modules ask `ownEntitlements` or `memberBenefits` and then decide. They never read a plan's name.

## Work in the background

The worker makes the first programs of a Market, starts versions that were planned for a time, counts delivered orders for the club, and looks again at members whose level may have changed.

## Example

The Pro plan gives 300 automatic photo cutouts a month. An admin wants 500. They change the draft of Pro, the panel says how many stores this touches, and they publish it for the first of the month. On that day the new version starts. `catalog` asks for the entitlement at the next cutout and gets 500. Nothing in `catalog` changed.

## When you change it

- A new benefit is a piece of the library in `domain/library/benefits.ts`, with its limits and its words. Then the module that gives the benefit asks for it.
- Never write `if (plan === 'pro')`. Ask for the entitlement.
- A plan is never deleted, only retired.
- Counting must be safe to repeat. A delivered order counts once, and a refund takes it back.

## If something goes wrong

| You see | Look at |
| --- | --- |
| A store lacks what its plan gives | Is the program on, and is the version published and started? |
| A buyer's level is old | The hourly review of members has not run |
