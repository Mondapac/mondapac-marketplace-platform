---
title: Shopping assistant
description: What the chat on the buyer site can do, what it must never do, and how to try it before buyers see it.
reviewed: 2026-12-30
sidebar:
  order: 4
offByDefault:
  switch: The shopping assistant
  where: Settings, Shopping assistant, and Buyer assistant chat in Settings, AI Gateway
  before:
    - A model has passed its evaluation and is chosen in AI Models
    - The key of the model is saved on Connections
    - The Privacy policy names the assistant
sources:
  - apps/web/src/assistant/**
  - docs/modules/assistant/settings.md
  - docs/modules/assistant/conversation.md
  - docs/adr/0019-ai-as-a-cross-cutting-capability.md
---

The assistant is a chat that helps a buyer find products and pages. It answers with cards that the platform fills, so prices, stock and badges never come from the AI.

- <i class="i-sparkles"></i> **Where on the site:** the button **Ask the assistant**. Not at checkout.
- <i class="i-users"></i> **Who sees it:** nobody, then the team, then a share of visitors, then everyone. An admin chooses.

## What it does and never does

| It can | It never |
| --- | --- |
| Find products, stores and categories | Writes a price or a badge of its own |
| Show the cart and suggest a change, if that is on | Changes the cart without a press of the buyer |
| Make a basket from a shopping list, if that is on | Pays, cancels an order or gives money back |
| Show the state of the buyer's own orders, if that is on | Sees the orders of somebody else |
| Lead to help and support | Gives a religious ruling, or advice about health or allergies |

The server checks every sentence of the AI and takes out those about prices, stock or certificates that it finds. The buyer then reads "Prices and stock are shown on the product page." or "Certificate details are shown on the product page." If you see one that came through, report it to the technical team.

## What is kept

The conversation is kept for the time in the settings and then deleted. A guest's is never kept longer than 30 days. What the buyer types goes to the AI service. Email addresses and long numbers are hidden first, other personal details are not. When an account is deleted, its chats are deleted with it. The buyer reads this in the chat, under **About this assistant**.

## When it does not answer

The shop works without it. If it is off, over its limit of money, or the AI does not answer, the buyer reads a short line with a link to the search or to support.

## Example

Before the start, Omid shows it only to the team. He asks: "Is the lamb from store B halal?" The answer shows the product card and says that certificate details are on the product page. It does not say yes or no. That is right.
