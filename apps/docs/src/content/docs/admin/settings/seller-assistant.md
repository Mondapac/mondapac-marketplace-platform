---
title: Seller assistant
description: Switch the assistant of the seller panel on or off and set its features and limits.
reviewed: 2026-12-30
covers:
  - admin:/settings/seller-assistant
offByDefault:
  switch: Seller assistant
  where: Settings > Seller assistant, the plan of the seller, and the capability in Settings > AI Gateway
  before:
    - A model has passed its evaluation and is chosen in AI Models
    - The plan of the seller includes the assistant
sources:
  - apps/admin/messages/en.json#settings
  - apps/admin/src/settings/seller-assistant*
---

The seller assistant helps shops in the seller panel. It explains and suggests. It never saves anything: the seller saves each change.

- <i class="i-star"></i> **Where:** open **Settings**, then **Seller assistant** under **AI**.
- <i class="i-users"></i> **Who can use it:** to see it, the role needs `assistant.settings.view`. To change it, it needs `assistant.settings.manage`. Every change asks for a two-step code, except only switching it off.

![The Seller assistant settings with the switch, the features and the limits](../../../../assets/admin/rest/seller-assistant.webp)

## When a seller sees it

Three things must be true:

1. **Seller assistant** is on here.
2. The plan of the seller includes it. See [Plans and overrides](/admin/memberships/plans/).
3. The capability is on in [AI Gateway](/admin/settings/ai-gateway/).

## The settings

- **Features:** what it may do, such as **Price list to drafts**, **Bulk edits** and **Today card**. A plan can allow less, but not more.
- **Limits:** how many messages, files and rows one person or shop may use in a short time. How many a month is part of the plan.
- **Keep chat text:** how long the texts of the chats are kept.

Switching it off needs only a reason, no code, when you change nothing else in the same save. The panel goes on without it.

## Example

The assistant gives wrong units in price lists. Tom takes **Price list to drafts** out of the features and saves. Sellers can still ask questions. When the fault is corrected, he adds the feature again.
