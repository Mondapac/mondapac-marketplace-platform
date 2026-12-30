---
title: system-requests
description: Changes of admins that a second admin looks at.
reviewed: 2026-12-30
covers:
  - module:system-requests
sources:
  - apps/api/src/modules/system-requests/domain/areas.ts
  - apps/api/src/modules/system-requests/contracts/recorder.ts
---

Some changes are too important for one pair of eyes. `system-requests` is the list **Inbox › System requests**: an admin changed something, and another admin approves it or sends it back.

Most changes are **live at once**. The second admin looks at them afterwards. If they reject one, the old value comes back. A few are the other way round: deleting, merging or importing is only a **proposal**, and it happens when the second admin says yes.

## Main ideas

- <i class="i-sliders"></i> **Area.** People, money, delivery, catalogue, certification, marketplace, content. Under **Settings › Approval rules** an admin decides which areas are looked at.
- <i class="i-inbox"></i> **Request.** The value before, the value after, who, and a note. It is open, approved, rejected or withdrawn.
- <i class="i-clock"></i> **Overdue.** Open for longer than the days that the Market allows. The admins get a reminder.
- <i class="i-copy"></i> **Reverter.** The function that brings the old value back. The module that owns the value writes it.

Changing the rules themselves is always looked at, so nobody can switch the check off quietly.

## What talks to it

- Any module, through a small interface of the platform. It calls it in the same transaction as the change, so there is no change without its request.
- The [admin panel](/api/reference/system-requests/admin/).

## Example

An admin moves the last time for a same-day delivery from 14:00 to 17:00. The panel asks for a note. The new value counts at once, and request SR-128 opens. The next morning a colleague reads "14:00 → 17:00, asked by support" and rejects it. The value is 14:00 again. The first admin sees the decision and its reason on the request.

## When you change it

- To have a new setting reviewed, name its area, call the recorder in the same transaction, and register a reverter.
- The reverter must cope with a value that has changed again since.
- Nobody decides about their own change.
- Never put a secret into before or after.

## If something goes wrong

| You see | Look at |
| --- | --- |
| No request was made | The area is off in this Market |
| "No longer possible" on reject | A newer change is on top. Decide that one first |
