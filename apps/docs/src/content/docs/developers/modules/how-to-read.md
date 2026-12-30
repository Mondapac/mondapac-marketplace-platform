---
title: How to read a module page
description: What every module page tells you, and where the full lists are.
reviewed: 2026-12-30
sources:
  - apps/api/src/modules/index.ts
---

There is one page for each module of the API. A page explains what the module is for, how it thinks and what to watch when you change it. It does not repeat lists that are made from the code.

Start with `catalog`, `ordering`, `payments` and `identity`. With these four you understand most of the others.

## What a page tells you

Most pages have these parts:

| Part | What you find there |
| --- | --- |
| The start | What the module owns, and what it leaves to others |
| Main ideas | The few words you must know, with their states |
| What talks to it | The panels, the site and the other modules |
| Work in the background | Events it hears and jobs on a timer |
| An example | One real case, from start to end |
| When you change it | Rules that a test or a reviewer will hold you to |
| If something goes wrong | What you see, why, and where to look |

## Words for developers

| Word | What it means here |
| --- | --- |
| Endpoint | One path and method of the API, such as `POST /cart/items` |
| Use case | One action, in one file, with its access rule at the top |
| Facade | The door of a module. Other modules use only this |
| Event | A note that something happened, such as "order paid" |
| Outbox | The table where an event is saved, together with the change |
| Worker | The same program as the API, but for events and timed jobs |
| Ledger | A list of money rows. A row is never changed, only answered by a new one |
| Read model | A copy made for fast lists. It can be built again at any time |
| Unit of work | Everything a use case writes, saved together or not at all |
| Migration | A file that changes the tables of the database, with a way back |
| Idempotency key | A key sent with a call. The same key twice does the work once |
| Correlation id | An id for one request. It finds all its lines in the log |
| BFF | The own server of a panel or the site. It passes the calls of the browser on to the API |
| Step-up | A fresh code that an important action asks for, also when you are signed in |

## The full lists

- <i class="i-columns"></i> **Tables, endpoints and uses:** [Modules](/developers/architecture/reference/modules/). The tables themselves are in `prisma/schema/<module>.prisma`, each with a comment.
- <i class="i-key"></i> **Permissions:** [Permissions](/developers/architecture/reference/permissions/).
- <i class="i-link"></i> **Endpoints of the API:** the group **Endpoints** of the [API reference](/api/start/overview/).
- <i class="i-bell"></i> **Events:** [Modules and events](/developers/architecture/domains/#who-hears-whose-events).

## Find your way in the folder

Every module has the same folders. Say you want to know why an order cannot be cancelled:

1. `presentation/` shows which endpoint the button calls, and which use case it runs.
2. `application/use-cases/` has one file for each action. The access rule is at its top.
3. `domain/` has the rule itself, with its test beside it.
4. `infrastructure/` shows how it is saved.

Most modules also have notes in `docs/modules/<module>/`: why it was built this way, and what was left for later. The notes are a diary, so when they and the code differ, the code is right.
