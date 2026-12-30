---
title: Admin panel
description: "The folder apps/admin: how a screen is built, and how to add one."
reviewed: 2026-12-30
sources:
  - apps/admin/src/nav.ts
  - apps/admin/src/server/bff.ts
  - apps/admin/src/settings/*.ts
  - docs/adr/0034-*.md
---

`apps/admin` is where the Mondapac team works. It is a Next.js app on port 3002. This page shows how a screen is put together. What each screen does for an admin is in the **Admin** guide.

## Start it

```bash
pnpm dev:admin
```

Open `http://admin.localhost:3002`. You need an account: see [Create the first admin](/developers/get-started/first-admin/).

## The folders

| Folder | What is in it |
| --- | --- |
| `app/(auth)` | Sign-in, password, invitation |
| `app/(shell)` | Every screen with the menu around it |
| `src` | One folder for each subject, with its screens and forms |
| `src/nav.ts` | The menu, and the permission of each entry |
| `src/server/bff.ts` | The paths the server passes on to the API |
| `messages/en.json` | Every text |

## Add a screen, step by step

Example: a page that lists the delivery partners.

1. **Check that the API has the endpoint** and which permission it needs.
2. **Allow it.** Add its path to the list in `src/server/bff.ts`. A path that is not there answers `404`.
3. **Make the page** in `app/(shell)/…/page.tsx`. It checks the permission on the server and reads the first data.
4. **Build the screen** in `src/` from the parts of `packages/ui`. If the list can have more than 50 rows, it is a [super list](/developers/apps/lists/).
5. **Add it to the menu** in `src/nav.ts`, with the permission. For a setting, add it to the settings menu instead.
6. **Write the texts** and run `node scripts/check-panel-messages.mjs --write`. See [Texts and translations](/developers/apps/texts/).
7. **Write the page of the guide.** The tests fail when a screen has none.

## How the screens behave

- The header has one row: the title and the buttons. Longer help is in the **Help** panel.
- On or off is a switch, never a checkbox.
- Delete and remove always ask first, and the question names the thing.
- A form with several fields has one **Save** bar. If somebody else changed the same thing meanwhile, the page says so and does not write over it.
- A sensitive action asks for a two-step code in the same place.
- A page a person may not open is not in the menu, and if you open its web address, a message says that you have no permission.

## If something goes wrong

| You see | Look at |
| --- | --- |
| The screen loads, but its data answers `404` | The list in `src/server/bff.ts` |
| The entry is not in the menu | Your role lacks the permission in `src/nav.ts` |
| A text shows as `orders.title` | See [Texts and translations](/developers/apps/texts/) |
| "Attempted to call … from the server" | A server page uses a function from a client file. Move it to a plain file |
