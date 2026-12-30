---
title: How to read a module page
description: What every module page tells you, and where the full lists are.
reviewed: 2026-12-30
sources:
  - apps/api/src/modules/index.ts
---

There is one page for each module of the API. A page explains what the module is for, how it thinks and what to watch when you change it. It does not repeat lists that are made from the code.

## What a page tells you

| Part | What you find there |
| --- | --- |
| The start | What the module owns, and what it leaves to others |
| Main ideas | The few words you must know, with their states |
| What talks to it | The panels, the site and the other modules |
| Work in the background | Events it hears and jobs on a timer |
| An example | One real case, from start to end |
| When you change it | Rules that a test or a reviewer will hold you to |
| If something goes wrong | What you see, why, and where to look |

## The full lists

- <i class="i-columns"></i> **Tables, addresses and uses:** [Modules](/developers/architecture/reference/modules/). The tables themselves are in `prisma/schema/<module>.prisma`, each with a comment.
- <i class="i-key"></i> **Permissions:** [Permissions](/developers/architecture/reference/permissions/).
- <i class="i-link"></i> **Addresses of the API:** the group **Addresses** of the [API reference](/api/start/overview/).
- <i class="i-bell"></i> **Events:** [Modules and events](/developers/architecture/domains/#who-hears-whose-events).

## Find your way in the folder

Every module has the same folders. Say you want to know why an order cannot be cancelled:

1. `presentation/` shows which address the button calls, and which use case it runs.
2. `application/use-cases/` has one file for each action. The access rule is at its top.
3. `domain/` has the rule itself, with its test beside it.
4. `infrastructure/` shows how it is saved.

Most modules also have notes in `docs/modules/<module>/`: why it was built this way, and what was left for later. The notes are a diary, so when they and the code differ, the code is right.
