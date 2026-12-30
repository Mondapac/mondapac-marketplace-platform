---
title: Reviews
description: Decide about reviews that wait for a person, that a store has reported, or that hold a photo.
reviewed: 2026-12-30
sidebar:
  order: 5
covers:
  - admin:/reviews/moderation
offByDefault:
  switch: Reviews
  where: Admin panel, Settings, Buyer reviews
  before: []
sources:
  - apps/admin/messages/en.json#reviews-moderation
---

Buyers write reviews about what they bought. Most go live by themselves. Some wait for you, because the platform found something in the text, or because a store reported them.

- <i class="i-shield-check"></i> **Where:** in the menu, under **Customers**, select **Reviews**.
- <i class="i-users"></i> **Who can use it:** admins with the permission to moderate reviews.

![The list of reviews to moderate with the text, the stars, the status and the open reports](../../../../assets/admin/daily/reviews.webp)

:::caution[The most important rule]
A true negative review is never hidden. "The bread was dry" stays, also when the store is angry. You decide only whether a review breaks a rule, not whether it is nice.
:::

## The views

- <i class="i-clock"></i> **Held**: buyers do not see it yet.
- <i class="i-flag"></i> **Reported**: a store or a buyer told us about it.
- <i class="i-ban"></i> **Hidden or removed**: decided before.

**Automatic checks** say what the platform found: a **Blocked word**, a **Phone number**, an **Email address**, a **Web address**, a **Street address**, **Repeated text** or **Has a photo**. Four checks look at the purchase and not at the text. They do not prove anything, so look whether it was a real purchase:

- **Delivered very soon after payment**: the order was handed over within 5 minutes of being paid.
- **Many first-time reviewers for this seller in one day**: at least 20 other people wrote their first review or rating for this store in the last 24 hours.
- **Same address as the seller** and **Same payment method as the seller**: the platform has these two checks, but nothing raises them yet.

## Decide about a review

1. Select the review. Read the text, the automatic checks and the open reports.
2. Look at every photo. It must show the product, and no faces of other people, no address and no document. With **Take off** you remove one photo and keep the review.
3. Under **Action**, choose what to do.
4. Choose a **Reason** from the list, and confirm. You type your two-step code, except for **Dismiss reports**.

![One review with its text, its reports and the actions](../../../../assets/admin/daily/review.webp)

| Action | What happens |
| --- | --- |
| <i class="i-check"></i> **Publish** | Buyers see it |
| <i class="i-ban"></i> **Hide** | Buyers no longer see it. You can bring it back with **Restore** |
| <i class="i-trash"></i> **Remove** | It is gone for good. Only for content that is illegal, defamatory or private. You type the code of the review to be sure |
| <i class="i-x"></i> **Dismiss reports** | The review stays, and the reports are closed |

You never edit the text. A review is shown as it was written, or not at all.

## A review about illness

If a review says that a product made somebody sick, and the store says that this is not true, the review is hidden until you decide. The page shows until when you should check it. Ask the store and the buyer separately what happened. Never give the store the name, the contact details or the order of the buyer. If the review breaks no rule, choose **Publish**.

## Example

A store reports a one-star review as "Fake review". The review says: "Two of six eggs were broken." You open it. The buyer bought the eggs last week, so the purchase is real. You select **Dismiss reports** with the reason **Not against policy**. The store can still answer in public.

## If something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| "No action applies to this review now." | It was removed, or the buyer deleted it | Nothing to do |
| "The photo couldn't be taken off. Try again." | A short fault | Try again |
| "Disputed: overdue since …" | A review about illness waits too long | Decide it first |
