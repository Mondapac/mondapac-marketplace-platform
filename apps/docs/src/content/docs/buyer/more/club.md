---
title: Mondapac Club
description: See your level, what it gives you, and how to reach the next one.
reviewed: 2026-12-30
sidebar:
  order: 5
covers:
  - web:/account/club
  - web:/club
offByDefault:
  switch: The buyer club
  where: Admin panel, Memberships, Programs, the buyer club, Program is on
  before:
    - At least one benefit for buyers is built. Today none works yet, and the program cannot be switched on with one of them
    - The levels, their conditions and their benefits are published
    - The page /club is published in the admin panel
sources:
  - apps/web/messages/en.json#account.club
  - apps/web/messages/en.json#plans
  - apps/web/src/account/club/club-page.tsx
  - apps/web/src/plans/**
---

The club gives regular buyers something back. You do not pay to join: your orders decide your level, and a higher level gives more benefits.

- <i class="i-star"></i> **Where:** type `/club` after the address of the site to compare the levels. Your own level is in your account under **Rewards**, then **Club details**.
- <i class="i-users"></i> **Who can use it:** every buyer with an account.

![The page Mondapac Club with the level, the progress to the next one and how the level is counted](../../../../assets/buyer/club.webp)

## How your level is counted

- <i class="i-check"></i> We count what you pay for products, after discounts, once they are delivered or collected.
- <i class="i-ban"></i> The delivery fee does not count. A refund is taken off.
- <i class="i-calendar"></i> When a level ends, we look at your last weeks again. Your level stays, goes up or goes down.

A mistake by a store or the delivery never takes away a level that you have.

## What you see

| Line | Meaning |
| --- | --- |
| "$40.00 more to reach Silver" | What is missing for the next level |
| "You are Silver until 31 March" | The last day of your level |
| "$25.00 more by 31 March to keep Silver" | What to do so that it stays |
| "You have done enough to keep it." | Nothing more to do |

Under **Your benefits** you find what the level gives, for example free delivery over an amount. It counts by itself in your cart.

## Example

Sara needs $150.00 for the next level and has $110.00. The page says "$40.00 more". She buys meat for $45.00. On the day it is delivered her level goes up, and her next cart shows the new benefit.

The names and the numbers here are an example. The page shows the real ones.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "We could not check your club benefits." | We could not work out your level just now | Select **Try again** |
| An order does not count | It is not delivered yet, or it was refunded | Wait until it is delivered |
