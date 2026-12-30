---
title: Shopping assistant
description: Switch the assistant for buyers on or off, choose who sees it and what it may do, and read what shoppers ask.
reviewed: 2026-12-30
covers:
  - admin:/settings/assistant
  - admin:/settings/assistant/insights
offByDefault:
  switch: Assistant switched on
  where: Settings > Shopping assistant, and Buyer assistant chat in Settings > AI Gateway
  before:
    - A model has passed its evaluation and is chosen in AI Models
    - The key of the model is saved on Connections
sources:
  - apps/admin/messages/en.json#settings
  - apps/admin/messages/en.json#assistant-insights
  - apps/admin/src/settings/assistant*
---

The shopping assistant is a chat window for buyers. These pages hold its settings and show what shoppers ask it.

- <i class="i-star"></i> **Where:** open **Settings**, then **Shopping assistant** under **AI**.
- <i class="i-users"></i> **Who can use it:** to see it, the role needs `assistant.settings.view`. To change it, it needs `assistant.settings.manage`. Switching it on asks for a two-step code.

![The Shopping assistant settings with its status and the choice of who sees it](../../../../assets/admin/rest/shopping-assistant.webp)

## Switch it on step by step

1. Look at **Status**. It says whether the key is set and what was spent today.
2. Turn on **Assistant switched on**.
3. Under **Show to**, begin with **Internal team only**. Then choose **A share of visitors**, and at last **All visitors**.
4. Select **Save settings** and enter your two-step code.

Off hides the assistant on the site at once. It also switches itself off when a spending cap is reached.

## Choose what it may do

Each ability has a switch and is off at the start:

| Switch | What it allows |
| --- | --- |
| **Basket proposals from a list** | A buyer pastes a shopping list and gets a basket to check |
| **Diet and allergy basket** | The basket leaves out products by allergen and diet |
| **Economic basket** | The basket looks for the lowest price |
| **Read photo of a list** | A buyer sends a photo of a list. The photo is not kept |
| **Order status** | A signed-in buyer asks about their own orders |
| **Current offers**, **Rating summaries**, **Check delivery area** | Cards with facts from the platform |

The assistant never changes a cart by itself. The buyer confirms each change. It does not decide whether something is halal: it shows only the badges that come from checked certificates.

You also set the welcome message, the language of its answers, how many messages a guest and a customer may send, and how long conversations are kept.

## What shoppers ask

The tab **Insights** counts the conversations and shows which questions found no answer. Use it to find missing products and unclear texts. It shows no names.

## Example

Omid switches the assistant on for the internal team. For two weeks the team asks it questions and writes down wrong answers. Then he chooses **A share of visitors** and 5%. The cost stays low, so he goes to 25% a week later.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "The assistant is switched on, but buyers do not see it yet" | No key or no model can be used | Add the key on [Connections](/admin/settings/connections/) and choose a model in [AI Models](/admin/settings/ai-models/) |
| **Daily cap** under **Last automatic switch-off** | The money for a day was used up | Read what was spent, then decide on the cap in [AI Gateway](/admin/settings/ai-gateway/) |
