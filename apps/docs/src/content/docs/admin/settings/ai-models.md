---
title: AI Models
description: Choose which AI model does each kind of task, test a model, and watch how it does.
reviewed: 2026-12-30
covers:
  - admin:/settings/ai-models
sources:
  - apps/admin/messages/en.json#ai-models
  - apps/admin/src/ai-models/**
---

An AI model does the work behind an AI feature. Here you choose the models for each kind of task and the order in which they are tried.

- <i class="i-star"></i> **Where:** open **Settings**, then **AI Models** under **AI**.
- <i class="i-users"></i> **Who can use it:** to see it, the role needs `settings.ai-gateway.view`. To change it, it needs `settings.ai-models.manage` and a two-step code.

![The AI Models page with the models of each kind of task](../../../../assets/admin/rest/ai-models.webp)

A kind of task without a model stays off. At the start no model is chosen, so no AI runs. The page then says **No model is usable for this task now.** That is normal until the technical team has made a model ready.

## Choose the models

| Task | What it is for |
| --- | --- |
| **Chat** | Conversations, such as the shopping assistant |
| **Extract** | Reading a text or a file into fields |
| **Write** | Drafts, such as product descriptions |
| **Vision** | Reading pictures |

1. For a task, add a model. The list has only models that may be used in this Market.
2. Add a second one for the time when the first does not answer. Put them in order with **Up** and **Down**.
3. You can choose a **Saver model**. It is cheaper and goes first when much of the money of the month is spent. **Saver threshold** sets when.
4. Select **Review changes**. It shows what changes and guesses the cost of a month.
5. Save and enter your two-step code.

A model that is retired, has no key or has not passed its evaluation cannot be chosen.

## Test a model

- **Evaluation** runs made-up samples on a model. You see the price first, and starting a run asks for your two-step code. A good result is only a candidate. The technical team records it before the model may be used.
- **Playground** gives one made-up sample to two models side by side. It costs a little.
- **Scorecard**, on the tab **Evaluation**, shows the last 30 days of real use: calls, cost, errors and speed.

**Mondapac Intelligence** is for the platform's own model. No such model is connected yet, so you have nothing to set there.

## Example

The first model for **Write** answers slowly on Fridays. Tom looks at the **Scorecard**: many calls timed out, and the second model did them. He moves the second model up, reads that the cost of a month goes from $40 to about $48, and saves.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "Some chosen models can't be used now" | A model was retired or has no key | Choose another one. Until then it is left out |
| "The saver model must be cheaper than model 1" | The saver costs as much | Choose a cheaper one |
| "Closed: budget used" | The money for evaluations is used up | Wait for the next month, or raise the cap in [AI Gateway](/admin/settings/ai-gateway/) |
