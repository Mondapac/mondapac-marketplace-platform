---
title: Configuration and secrets
description: "\"The three places for a setting, which one wins, and how to handle a key.\""
reviewed: 2026-12-30
sources:
  - .env.example
  - apps/api/src/platform/config/app-config.ts
  - apps/api/src/platform/connections/connections.ts
  - docs/adr/0080-*.md
  - config/markets/README.md
---

A setting is in one of three places. If you know which, you know who may change it and when it counts.

## The three places

| Place | What it holds | Who changes it | Counts from |
| --- | --- | --- | --- |
| Environment | What a server needs to start | The operator | The next start |
| Market file | What a country is: currency, languages, areas | A developer | The next release |
| Admin panel | What the team decides | An admin | A few seconds later, or a date |

For the same value, the admin panel wins over the Market file, where the panel has it.

- The variables of the environment are listed on [Environment variables](/developers/get-started/reference/environment-variables/).
- The Market files are in `config/markets`. There is one for each Market, and the program checks it at the start.
- What the panel can change is in the admin guide, for example [Connections](/admin/settings/connections/).

## Variables without a default

The program stops instead of guessing. `APP_ROLE` says what this process is. `HOSTED_MARKETS` says for which Markets it works. A wrong value also stops it, and the message names the variable, but never shows the value.

Some values are refused on a server, for example a test route for AI, or the local way to protect personal keys. So a setting that is only for your computer cannot slip into production.

## Keys of other services

Stripe, couriers, maps, address search and email need keys. For these there are two ways:

- <i class="i-lock"></i> **In the panel**, under **Settings › Connections**. This is the better way. The key is encrypted before it is saved, and nobody can read it again, only replace it.
- <i class="i-file"></i> **In the environment** of the server. This is the older way. It is used only until a key has been saved in the panel.

To save keys in the panel, the server needs one wrapping key. On your computer:

```bash
node scripts/connection-key.mjs
```

Then set `CONNECTION_KEY_WRAPPER=file` and `CONNECTION_KEY_FILE`. On a server it is a key in AWS KMS: `kms` and `CONNECTION_KEY_KMS_KEY_ARN`. Give the API and the worker the same values.

## Change a key without a break

Example: a new key for a courier.

1. Make the new key at the courier. Leave the old one.
2. Open **Settings › Connections**, choose the courier and enter the new key. The page asks for your two-step code.
3. Press the check. It asks the courier whether the key works.
4. Save. Every server uses it within about 15 seconds. No restart is needed.
5. Delete the old key at the courier.

For the secret that signs messages to us, the old one is accepted for some more hours, because messages may be on their way.

A saved key does not turn the service on. Most services have a switch of their own.

## Rules for secrets

- Never in the repository, in a chat, in a ticket or on a picture of the screen. The repository is public.
- Every place has its own keys: your computer, staging, production.
- Stripe keys are test keys. A live key stops the start.
- A key gets only the rights it needs.
- Write down who has access, not the key.
- A key that somebody saw is not secret any more. Replace it at once: see [Incident response](/developers/operation/incident-response/).

Two keys are different, because they protect data: the wrapping key of the personal keys, and the one of the connections. If the first is lost, the personal data can never be read again. They are never the same key, and never shared between two servers.

## If something goes wrong

| You see | Look at |
| --- | --- |
| The process stops at the start | The message names the variable |
| A key from the environment has no effect | One is saved in the panel, and that one wins |
| The connections page cannot save | `CONNECTION_KEY_WRAPPER` is not set |
| The panel uses the new key, but emails do not | The worker has other values than the API |
