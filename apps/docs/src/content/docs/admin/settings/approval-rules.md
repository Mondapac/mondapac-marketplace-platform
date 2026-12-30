---
title: Approval rules
description: Choose which kinds of changes a second admin has to look at.
reviewed: 2026-12-30
covers:
  - admin:/settings/review-policy
sources:
  - apps/admin/messages/en.json#system-requests
  - apps/admin/src/system-requests/**
---

Some changes on the platform should be seen by two people. Here you choose the areas where this counts.

- <i class="i-clipboard"></i> **Where:** open **Settings**, then **Approval rules** under **Team & access**.
- <i class="i-users"></i> **Who can use it:** to see it, the role needs `system-requests.policy.view`. To change it, it needs `system-requests.policy.manage` and a two-step code.

![The Approval rules with the areas, the switch for review and the risk of each one](../../../../assets/admin/rest/approval-rules.webp)

## How a review works

A change in an area with review **goes live at once**. At the same time a request opens in **Inbox**, under **System requests**. A second admin approves it, or puts the previous value back.

Putting back never gives access. When a permission was removed by mistake, change the role again.

A few very sensitive steps are different: they wait, and nothing happens before the approval. The window says so when you make such a change. They wait only while **Review** is on for their area. **Keep People and Money on.** With People off, an invitation with protected permissions goes out without a second admin.

## Change an area

1. In the row of the area, turn **Review** on or off, and choose the risk. The areas are people, money, delivery, catalogue, certification, marketplace and content. Today **Content** covers only the texts of emails. Pages, menus, the blog and slides are not reviewed here.
2. Save, read the window, and enter your two-step code.

While **Review** is on for Money, its changes count as high risk. **If you turn it off, no second admin looks at them.** A change of the areas or of the days on this page is always reviewed.

**Days before an open request is overdue** sets when a request gets a flag. It never expires.

## New certificate types

**New certificate types need a second admin** means that nobody can activate a type that they proposed. If you are the only admin, invite a second one. Only when that is not possible, turn it off for a short time. Nobody reviews this switch.

## Example

Three new colleagues start to work on the settings of the site. Omid turns on **Review** for **Marketplace**. In the first month a colleague saves a wrong link under **Social media**. It is on the site at once, but Sara sees the request the same morning and puts the old value back.
