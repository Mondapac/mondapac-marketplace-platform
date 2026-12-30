---
title: reviews
description: Reviews of products, ratings of shops, and how they are checked.
reviewed: 2026-12-30
covers:
  - module:reviews
sources:
  - apps/api/src/modules/reviews/domain/eligibility.ts
  - apps/api/src/modules/reviews/domain/moderation.ts
  - apps/api/src/modules/reviews/contracts/permissions.ts
---

Only a buyer who received something may say how it was. `reviews` keeps their words and stars, checks them, and works out the averages.

## Main ideas

- <i class="i-star"></i> **Product review.** Stars, a title, a text and photos. One for each buyer and product.
- <i class="i-store"></i> **Seller rating.** Three short questions about one order. No free text.
- <i class="i-flag"></i> **Held.** An automatic check found something, such as a phone number or a blocked word. An admin decides.
- <i class="i-mail"></i> **Reply.** The shop answers once, in public.
- <i class="i-chart"></i> **Summary.** The average of a product or a shop. It is built from the published reviews and can always be built again.

## What talks to it

- The [buyer site](/api/reference/reviews/site/), the [seller panel](/api/reference/reviews/seller/) and the [admin panel](/api/reference/reviews/admin/).
- It asks `ordering` whether the order was delivered. That answer is never copied here.
- `search` copies the averages to sort results.

## Example

Sara received dates from a shop. She gives 4 stars and writes "Good, call me on 04…". The check finds a phone number and holds the review. Sara takes the number out. The review still waits for a person: an admin reads it and publishes it. The average of the product moves from 4.5 to 4.4, and the shop gets a notice and can answer.

## When you change it

- A shop can report a review but never delete one. An admin hides it with a reason, and the reason stays.
- A bad review may not be treated worse than a good one. A check looks at words, not at stars.
- An AI never decides about a review.
- Buyers see a short name, never the account.

## If something goes wrong

| You see | Look at |
| --- | --- |
| The button to review is missing | Not delivered yet, or the time to review is over |
| Many reviews are held | The blocked words under **Settings › Blocked words**. One word may be too broad |
