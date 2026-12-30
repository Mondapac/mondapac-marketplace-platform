---
title: assistant
description: The chat helper of the buyer site and the helper of the seller panel.
reviewed: 2026-12-30
covers:
  - module:assistant
sources:
  - apps/api/src/modules/assistant/domain/assistant-settings.ts
  - apps/api/src/modules/assistant/contracts/ai-capabilities.ts
  - docs/adr/0019-*.md
offByDefault:
  switch: Buyer assistant and seller assistant
  where: Settings, AI, for each Market
  before:
    - An approved route to a model in the region of the Market
    - A recorded and passed evaluation of that model
    - A contract that forbids training with our data
---

`assistant` lets a buyer ask in their own words, such as "a dinner for six, no nuts", and helps a store to write prices and texts. It is only the conversation. The models are called by the platform, see [AI gateway](/developers/architecture/ai-gateway/).

## Main ideas

- <i class="i-sparkles"></i> **Conversation.** Of one buyer or one guest. The text is encrypted and deleted after a time.
- <i class="i-search"></i> **Tool.** Something the assistant may do: search, read a product, look at the buyer's own orders. A tool only reads, or prepares a draft.
- <i class="i-layout"></i> **Card.** A product in the answer. Our code draws it from the catalogue. The model writes only the sentence around it.
- <i class="i-list-checks"></i> **Change set.** What the helper of a store suggests: new prices or numbers in stock. Nothing changes until a person confirms.

## What talks to it

- The [buyer site and seller panel](/api/reference/assistant/site/), and the [settings](/api/reference/assistant/admin/) in the admin panel.
- It uses the same facades as the screens, with the rights of the person who asks.

## What it may not do

- Say that something is certified. Only the badge from `certification` does that.
- Give a religious ruling, or advice about health and allergies.
- Order, pay, refund or approve anything.

## Example

"I want chicken for a barbecue." The model does not answer from memory. It asks for a search with the word "chicken", and with a category if one fits. The search returns up to six products. The model writes one sentence, and our code draws a card for each product found, with today's price and its badge. If the buyer asks about the price or a certificate, the answer is: see the card.

## When you change it

- The security tester reviews it, always. The rules are in decision record 19.
- What a person or a file says is data, never an order to the program. Add a test with a text that tries to give orders.
- The page must work with the assistant off. Test that way to the end.
- A new text for the model is a new version and needs a new evaluation.

## If something goes wrong

| You see | Look at |
| --- | --- |
| The assistant is not there | It is off by default, for the Market or for this store, or the budget of the day is used up |
| It answers with an apology | The answer broke a rule and was replaced. The log has the code, not the text |
