---
title: API
description: "The folder apps/api: how it starts, where things are, and how to add an endpoint."
reviewed: 2026-12-30
sources:
  - apps/api/package.json
  - apps/api/src/main.ts
  - apps/api/src/app.module.ts
  - apps/api/src/openapi.ts
---

`apps/api` is the only program that talks to the database. The buyer site and the panels ask it for everything. For the ideas behind it, read [Backend](/developers/architecture/backend/) first; this page is for finding your way in the folder.

## Start it

```bash
pnpm dev                 # role api, starts again when you save a file
pnpm dev:worker          # role worker, no automatic restart
pnpm dev:photo-worker    # role photo-worker, only for the photo studio
```

- `http://localhost:3000/health/ready` says whether it can reach the database.
- `http://localhost:3000/docs` lists every endpoint. It is there when `API_DOCS_ENABLED=true`.

## The folders

| Folder | What is in it |
| --- | --- |
| `src/modules` | One folder for each module. This is where you work |
| `src/platform` | What every module needs: Market, rights, transactions, events, files, mail |
| `src/verticals` | Empty today. A place for new kinds of business, such as restaurants |
| `src/main.ts` | The start, for all three roles |
| `test` | Tests that go through HTTP, and in `test/db` those that need the database |

The tables are in `prisma/schema`, at the top of the repository.

## Add an endpoint, step by step

Example: a store wants to hide its phone number.

1. **Find the module.** The phone number is in the profile, so it is `sellers`. The [module pages](/developers/modules/how-to-read/) help.
2. **Write the rule** in `domain`, with its test. It is plain TypeScript.
3. **Write the use case** in `application`. Name the permission, read the store of the caller, save. A short example is on [Sign-in, roles and permissions](/developers/architecture/access/).
4. **Add the column**, if you need one. See [Database, roles and migrations](/developers/architecture/database/).
5. **Write the controller** in `presentation`. Its input class checks every field and refuses one it does not know. Describe the answers and the error codes there: the API reference is made from it.
6. **Test it through HTTP**: right, not signed in, no permission, another store, wrong input.
7. **Let the panel pass it on.** Each app has a list of paths that its server passes on. See [Seller panel](/developers/apps/seller-panel/).
8. Run `pnpm boundaries`, then the checks on [Code checks](/developers/quality/code-checks/).

## Rules

- A controller holds no rule. It reads the request, calls one use case and turns the result into an answer.
- An expected problem is a value with a code, not an exception.
- Use the clock and the id maker that are handed in, never `new Date()`.
- Import another module only through its `contracts`.
- Put no personal data in a log.

## If something goes wrong

| You see | Look at |
| --- | --- |
| "Nest can't resolve dependencies" | The provider is missing in the module file, or the other module does not export it |
| `404` for a new endpoint | The API was not started again, or the path in the controller is another one |
| The panel gets `404`, but the API answers | The path is not on the list of the app's server |
| `pnpm boundaries` names your file | You imported something private of another module |
