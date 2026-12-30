---
title: Create the first admin
description: Make the first and the second admin account of a Market from the command line.
reviewed: 2026-12-30
sources:
  - apps/api/src/identity-admin.ts
  - apps/api/src/modules/identity/presentation/commands/admin-operator-commands.ts
---

A new database has no admin, and the admin panel has no sign-up page. So the first admin of a Market gets an invitation from the command line. This page shows how.

If you started with sample data, you do not need this page: the loader has already made two admins. See [Try the platform with sample data](/developers/get-started/sample-data/).

## Before you start

- The database is migrated and Docker runs (see [Local setup](/developers/get-started/local-setup/)).
- The worker has run at least once. It writes the roles into the new database, and it sends the invitation.
- The admin panel runs.

## The first admin

1. Build the API once: `pnpm --filter @mondapac/api build`.
2. In the folder of the repository, run:

   ```bash
   APP_ROLE=api node apps/api/dist/identity-admin.js first-admin --market AU --email you@example.com
   ```

   In the Windows command prompt, write `set APP_ROLE=api` on a line of its own, and then the command without `APP_ROLE=api` at its start. The same counts for the other commands on this page.

3. The answer is one line of JSON with `invitation.issued`.
4. Open the invitation. On your computer every mail lands in `http://localhost:8025`.
5. Follow the link, choose a password, and scan the code with an authenticator app. The panel then shows recovery codes. Keep them.

You are now a **Platform Administrator**. This role holds every permission.

If your API uses the local copy of the Market settings, set the same `MARKET_CONFIG_DIR` and `SERVICE_AREA_CONFIG_DIR` in this terminal as well. Else the link in the mail may lead to the wrong address.

## The second admin

Some changes need two people: one asks and another approves. So a Market needs a second admin early.

```bash
APP_ROLE=api node apps/api/dist/identity-admin.js second-admin --market AU --email reviewer@example.com
```

This works once, while there is exactly one admin. Invite everybody after that in the admin panel, under **Settings › Admins**.

## An admin lost the phone

First make sure that it is really this person: call them on a number you already know. Never do it only because of an email or a chat message.

Then another admin can reset the two-step sign-in in the panel. Only when no other admin can, an operator runs this:

```bash
APP_ROLE=api node apps/api/dist/identity-admin.js reset-admin-second-factor --market AU --email you@example.com
```

It ends every session of that account. At the next sign-in the person gets an email with a link to set up the authenticator app again. If their mailbox may be in the wrong hands too, disable the account instead.

The command prints a line with the name of the computer user who ran it. Keep this line. On a server it only says `node`, so also write down who ran it, when and why. There the program is inside the container: `docker compose --env-file .env.production -f docker-compose.prod.yml exec api node dist/identity-admin.js …`.

## The exit code

| Code | Meaning |
| --- | --- |
| `0` | Done |
| `2` | Declined, with the reason in the answer |
| `1` | Refused: the command or the settings are wrong |

## If something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| `first-admin.exists` | The Market has an admin | Ask that person for an invitation |
| `second-admin.no-first-admin` | There is no first admin yet | Run `first-admin` first |
| `MIGRATION_DATABASE_URL: must not be set for the application` | The terminal holds the address of the migration role | Run `unset MIGRATION_DATABASE_URL`. Do not start the command with `node --env-file=.env` |
| `Cannot find module …/dist/identity-admin.js` | The API is not built | Do step 1 |
| No mail arrives | The worker does not run | Start `pnpm dev:worker` |
