---
title: Reviews
description: Write a review of what you bought, rate the store, and change or delete your words.
reviewed: 2026-12-30
sidebar:
  order: 1
covers:
  - web:/account/reviews
  - web:/review-policy
offByDefault:
  switch: Reviews
  where: Admin panel, Settings, Buyer reviews
  before:
    - The team that checks reviews knows the work
    - The Review policy on the site fits the settings
sources:
  - apps/web/messages/en.json#reviews
  - apps/web/messages/en.json#review-policy
  - apps/web/src/account/reviews.tsx
  - config/markets/AU.json#reviews
---

After your order arrives you can say how it was. Only buyers who got the product can review it, so you can trust what others write.

- <i class="i-star"></i> **Where:** in your account, open **Reviews**. You also find **Review this order** on the page of the order.
- <i class="i-users"></i> **Who can use it:** you, when your order was delivered or collected. An order that was refunded counts too.

![The page My reviews with a published review and the buttons Edit and Delete review](../../../../assets/buyer/reviews.webp)

## Write a review

1. Open the tab **To review** and find the order.
2. Give each product 1 to 5 stars. Leave a product without stars if you want to do it later.
3. If you like, choose quick tags such as **Fresh**, write a title and a few words. You can add photos if you see the button for it.
4. Rate the store. Only the store and Mondapac see the reason you choose. Others see the result only together with other ratings.
5. Select **Submit**.

You have some weeks after the delivery. The page shows the last day.

Your review shows your first name and the first letter of your last name. Choose **Show me as "Verified buyer"** to leave out your name.

## What happens next

- <i class="i-check"></i> **Published:** a review without a problem shows at once.
- <i class="i-clock"></i> **Being checked:** a person looks at it first. This is always so with photos.
- <i class="i-bell"></i> **Notifications** in your account tells you when it is checked, or when the store replied.

We never hide a review because it is negative. We give no reward for a review, and a store must not offer one.

## Change or delete it

Under **Your reviews** select **Edit** or **Delete review**. You can edit for a limited time, and delete at any time. **What you delete cannot come back.**

## Read what others say

On a product page you can show only reviews with a number of stars, or with photos when there are any. **Helpful** marks a good review. **Report** tells us about one that breaks the rules, for example because it shows a phone number.

## Example

Sara got dates and bread. She gives the dates 5 stars and the tag **Fresh**. The bread was dry, so she gives it 2 stars and writes: "The crust was hard on the first day." Both show the same afternoon. Two days later the bakery replies, and Sara sees it under **Notifications**.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "Only delivered orders can be reviewed." | The order is on its way | Wait until it is delivered |
| "The time to review this order has ended." | The last day is over | Nothing. You can review your next order |
| **Not shown** | The review breaks a rule. The page says which one | Edit it, or contact us if you think we are wrong |
| "That file is too large." | A photo is 25 MB or more | Choose a smaller photo |
