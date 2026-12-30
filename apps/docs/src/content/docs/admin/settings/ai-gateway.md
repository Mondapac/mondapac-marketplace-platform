---
title: AI Gateway and Write with AI
description: Stop all AI at once, switch single AI features on or off, and set how much AI may spend.
reviewed: 2026-12-30
covers:
  - admin:/settings/ai-gateway
  - admin:/settings/ai
offByDefault:
  switch: The switches of the capabilities
  where: Settings > AI Gateway > Capabilities, and Settings > Write with AI
  before:
    - A model has passed its evaluation for the feature
    - A key for the model is saved
sources:
  - apps/admin/messages/en.json#ai-gateway
  - apps/admin/messages/en.json#ai-settings
  - apps/admin/src/ai-gateway/**
  - apps/admin/src/ai-settings/**
---

Every use of AI on the platform goes through one place. Here you can stop all of it, and set what each feature may do and spend.

- <i class="i-star"></i> **Where:** open **Settings**, then **AI Gateway** under **AI**.
- <i class="i-users"></i> **Who can use it:** to see it, the role needs `settings.ai-gateway.view`. To change it, it needs `settings.ai-gateway.manage`.

![The AI Gateway with the emergency stop and the capabilities](../../../../assets/admin/rest/ai-gateway.webp)

## Stop all AI

1. Under **Note**, write why.
2. Select **Stop all AI**.

It works at once and needs no code. Shops and buyers can go on with everything, only without AI. **Switch AI on again** asks for your two-step code.

## Switch one feature on or off

Under **Capabilities** each feature has its own switch, such as **Description writer for sellers** or **Food label photo reading**. Off needs no code. On asks for your two-step code.

A feature runs only when all of these are true: its switch is on here, the switch on its own page is on, and its model has passed the evaluation. So turning a switch on here may change nothing yet.

## Set the caps

Under **Spending caps** you set how many US dollars AI may use in a day or a month: for the Market, for each feature, each seller and all guests. When a cap is reached, AI stops for that part and the page works without it. `none` means no cap. A higher cap asks for your two-step code.

**History** shows the changes of one setting. **Restore** sets an old value again, and always asks for a code.

## Write with AI

**Settings › Write with AI** has the switch for drafts of product descriptions, for admins and sellers. It needs `settings.ai.manage`. The card **Server setup** tells you why AI is not available, for example because no key is set. Every draft is only a proposal. A person reads it and saves it.

## Example

On Monday the cost of the description writer is three times as high as usual. Tom opens the page, turns **Description writer for sellers** off, and looks at the history. On Tuesday he sets a lower cap for each seller and turns the feature on again.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| **held off by the emergency stop** | All AI is stopped | Find out why before you switch AI on again |
| "AI is switched off for the whole platform." | The switch of the server is off | Only the technical team can change it |
| "The buyer chat day cap can't be above its month cap." | The two caps do not fit | Lower the day cap |
