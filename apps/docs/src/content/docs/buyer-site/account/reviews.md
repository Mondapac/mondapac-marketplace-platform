---
title: Reviews
description: Who can write a review, when it shows, and what the team says to a buyer or a seller.
reviewed: 2026-12-30
sidebar:
  order: 3
covers:
  - web:/account/reviews
  - web:/review-policy
offByDefault:
  switch: Reviews
  where: Settings, Buyer reviews
  before:
    - The team that checks reviews knows the work
    - The Review policy on the site fits the settings
sources:
  - apps/web/src/reviews/**
  - apps/web/src/account/reviews.tsx
  - apps/web/messages/en.json#review-policy
  - docs/modules/reviews/notes.md
---

Buyers review the products they got and rate the store. The rule behind everything: a review must be real, and nobody hides it because it is bad.

- <i class="i-star"></i> **Where on the site:** product pages, `/account/reviews`, the page of an order, and the rules at `/review-policy`.
- <i class="i-users"></i> **Who can write one:** a buyer whose order was delivered or collected, also when it was refunded. Never the team of the store itself.

![The page My reviews with a published review and the buttons Edit and Delete review](../../../../assets/buyer/reviews.webp)

## From writing to showing

1. The buyer gives stars. Words and tags are optional. Photos have a switch of their own, which is off at the start, also after reviews are on.
2. An automatic check looks for phone numbers, links, bad language and the like.
3. A clean review shows at once. One that was flagged, and every one with a photo, waits for a moderator.
4. The buyer reads the result under **Notifications**.

The number of stars never decides whether a review waits.

## What each side can do

| Who | Can | Cannot |
| --- | --- | --- |
| Buyer | Edit for a limited time, delete at any time, leave out the name | Review the same product twice |
| Store | Answer once in public, report a review | Hide, change or delete one |
| Moderator | Hide or remove it for a reason in the policy | Change the words |

There is one special case: when a review says that a product made somebody sick and the store says that this is not true, the review can be hidden until a person has checked it. This is a setting of its own.

## Example

A seller calls, angry about 1 star: "Delete it, it hurts my shop!" Omid reads the review: "The rice came two days late." It breaks no rule, so it stays. He shows the seller how to answer it in public, and that the late delivery was the fault of the courier.
