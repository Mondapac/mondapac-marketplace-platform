---
title: settings
description: "The settings an admin can change without a release: switches, law rules, connections and blocked words."
reviewed: 2026-12-30
covers:
  - module:settings
sources:
  - apps/api/src/modules/settings/domain/definitions.ts
  - apps/api/src/modules/settings/domain/law-rules.ts
  - apps/api/src/modules/settings/contracts/settings.facade.ts
---

A setting can be in one of three places. This module is the second row:

| Where | Who changes it | For what |
| --- | --- | --- |
| `config/markets/AU.json` | A developer, with a release | What rarely changes, and the starting values |
| **Settings** in the admin panel | An admin, at once | What the business decides |
| Environment variables | The person who runs the server | Web addresses and secrets of this server |

Some settings live in the module that uses them, such as the wallet's limits. This module holds those that many need.

## Main ideas

- <i class="i-sliders"></i> **Setting.** Declared in code with its allowed values, its value at the start, and a **safe value** for when the database cannot be read.
- <i class="i-calendar"></i> **Law rule.** A number the law gives, such as how long an invoice is kept. It has a start date, a source, and needs a two-step code. A change of the law needs no release.
- <i class="i-link"></i> **Connection.** The keys of a service, such as the address search. They are sealed: after saving, nobody can read them again, also not in the panel.
- <i class="i-ban"></i> **Blocked words.** Words that are not allowed in reviews and other texts, for each language.

## What talks to it

- The admin panel: [law rules](/api/reference/settings/admin-law-rules/), [connections](/api/reference/settings/admin-connections/), [AI models](/api/reference/settings/admin-ai-models/) and [the rest](/api/reference/settings/admin-other/).
- Every module reads through the facade, at the moment it needs the value.

## Example

The law changes: from 1 July a document must be kept for seven years instead of five. An admin opens **Settings › Rules**, enters 7 years from 1 July with the source, looks at what it touches, and confirms with a code. Until 30 June the clean-up works with five years. On 1 July it works with seven. Nobody touched the code.

## When you change it

- A new setting is a definition, words for the panel, and a decision about the safe value. "Off" is the safe value of anything new.
- Never keep a setting in the memory of a process for long. There are several servers.
- A number from the law is a law rule, never a constant.
- Never use the key of a removed setting again. Old values may still be saved under it, and they would count again.

## If something goes wrong

| You see | Look at |
| --- | --- |
| A change does nothing | It may start at a later date, or wait for a second admin |
| A key was saved but the old one is used | Other servers read connections every few seconds. Wait a moment |
| A connection says that it cannot be read | The sealing key of this server is another one. See [Configuration and secrets](/developers/operation/configuration/) |
