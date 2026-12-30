---
title: Buyer reviews
description: Decide whether buyers review products and shops, how a review is published, and what sellers may do.
reviewed: 2026-12-30
offByDefault:
  switch: Reviews
  where: Settings, Buyer reviews
  before:
    - The team that checks reviews knows the work
    - The Review policy on the site fits the settings
covers:
  - admin:/settings/reviews
sources:
  - apps/admin/messages/en.json#reviews-settings
  - apps/admin/src/reviews-settings/**
---

Buyers can review the products of a delivered order and rate the shop. This page has all rules for it.

- <i class="i-star"></i> **Where:** open **Settings**, then **Buyer reviews** under **Catalogue**.
- <i class="i-users"></i> **Who can use it:** to see it, the role needs `settings.reviews.view`. To change it, it needs `settings.reviews.manage` and a two-step code.

![The Buyer reviews settings with the status and what buyers rate](../../../../assets/admin/rest/buyer-reviews.webp)

## Turn reviews on

| Status | What happens |
| --- | --- |
| **Off** | Nobody writes or sees reviews. The old ones are kept |
| **Internal only** | Only the team accounts write and see them. Choose their customer group under **Team group** |
| **Read only** | Published reviews stay on the site. No new ones |
| **On** | Buyers with a delivered order review and rate |

## Choose how a review is published

- **Publish clean reviews at once:** a review that passes the automatic checks goes on the site. A flagged one waits for a moderator.
- **Hold every review with text:** stars alone go on the site, and texts wait.
- **Hold every review:** all of them wait.

The mode is the same for every star. A low rating is never held because it is low.

**Automatic checks** look for bad language, phone numbers, email addresses, links and the like. The words come from [Blocked words](/admin/settings/blocked-words/). A review with a photo always waits for a moderator.

## The other rules

| Part | What you set |
| --- | --- |
| **Time limits** | How long after delivery a buyer can review, and how long they can edit |
| **Who can review** | Refunded orders, pickup orders, and reviews as "Verified buyer" |
| **Seller replies** and **Seller reports** | Whether a shop may answer once in public, and report a review to the moderators. A shop can never hide a review |
| **Buyer reports** | How many buyers must report a review before a moderator reads it |
| **Quick tags** and **Photos** | What a buyer can add |

**Hide a disputed review about illness until it is checked** is special. It counts only when the review says that a product made somebody sick and the seller says that this is not true. The Review policy on the site describes it, so change the policy first.

## Emergency stop

**Emergency stop** hides every review and rating at once and stops new ones. Nothing is deleted. Enter a reason and your two-step code. When you turn it off, reviews show again as the status says.

## Example

Reviews start next month. Omid makes a customer group with ten colleagues, chooses it as **Team group**, and sets the status to **Internal only**. For two weeks they write reviews of their own orders. Then he sets the status to **On** and the mode to **Hold every review with text**, until the moderators know the work.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "With none, Internal only works like Off." | No team group is chosen | Choose a customer group |
| "The shortest can't be more than the longest." | The two lengths do not fit | Correct one of them |
| "Emergency stop is on" | Somebody stopped all reviews | Read the reason in the history before you turn it off |
