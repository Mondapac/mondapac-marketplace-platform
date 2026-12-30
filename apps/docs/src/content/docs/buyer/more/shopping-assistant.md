---
title: Shopping assistant
description: Ask for products in your own words, and know what the assistant can and cannot do.
reviewed: 2026-12-30
sidebar:
  order: 7
offByDefault:
  switch: The shopping assistant
  where: Admin panel, Settings, Shopping assistant, and Buyer assistant chat in AI Gateway
  before:
    - A model has passed its evaluation and is chosen
    - The Privacy policy names the assistant
sources:
  - apps/web/messages/en.json#assistant
  - apps/web/src/assistant/**
---

The assistant is a chat that helps you find products and pages. It is a computer program (AI), not a person, and it can make mistakes.

- <i class="i-sparkles"></i> **Where:** the round button **Ask the assistant** at the bottom of a page.
- <i class="i-users"></i> **Who can use it:** it depends on what Mondapac has opened. It may ask you to log in first.

## Ask something

1. Select **Ask the assistant**.
2. Type what you need, for example "rice for a big family", or choose one of the questions.
3. Look at the cards in the answer. Select a card to open the product.

It can also lead you to a page, such as the one about delivery. If Mondapac has opened it, it can show your cart, and you can paste a shopping list and get a basket. **It never changes your cart by itself:** you select **Add to cart**.

## What it cannot do

- <i class="i-ban"></i> It takes no payment and changes no order or address.
- <i class="i-ban"></i> It does not say whether something is halal. Look at the badge of the product, see [Certificates and badges](/buyer/find-and-buy/certificates-and-badges/).
- <i class="i-ban"></i> It gives no advice about health or allergies. Read the label.

## Your privacy

What you type, and what the assistant looks up for you, such as your cart, goes to an AI service that writes the answer. **Do not type card details, passwords, log-in codes or anything about your health.**

Your chat is kept for a limited time and then deleted. **About this assistant** in the chat says how long. When you are logged in, you can delete a chat under **Your conversations**. If you delete your account, all its chats are deleted too.

## Example

Alex types: "I need something sweet for ten guests, under $30." The assistant shows three boxes of dates and one of baklava. Alex opens the baklava, looks at the date on the pack and the price, and adds it to the cart on the product page.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "You have sent a lot of messages." | There is a limit for a short time | Try again in a few minutes |
| "This chat is full." | A chat holds a number of messages | Select **New chat** |
| **The assistant is switched off** | Mondapac turned it off for now | Search the site, or contact support |
| "To plan a basket, we need your OK to use your saved food preferences for it." | You saved them before the wording named the assistant | Open [Food preferences](/buyer/account/food-preferences/), read the new wording, tick the box and save again |
| A wrong answer | It can make mistakes | Select **Bad answer**, and trust the product page |
