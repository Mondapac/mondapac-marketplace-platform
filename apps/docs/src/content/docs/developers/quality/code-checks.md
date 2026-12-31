---
title: Code checks
description: What pnpm verify checks, what each message means, and what to run when.
reviewed: 2026-12-31
sources:
  - package.json#scripts
  - scripts/lint.mjs
  - scripts/check-panel-boundaries.mjs
  - apps/api/.dependency-cruiser.cjs
---

Besides the tests, small programs read the code and look for mistakes that people miss. One command runs almost all of them:

```bash
pnpm verify
```

It needs PostgreSQL and takes a while. Only `pnpm docs:touched` is separate. While you work, run the single ones.

## What is checked

| Command | What it looks for |
| --- | --- |
| `pnpm typecheck` | Values of the wrong kind |
| `pnpm lint` | Risky code, and the form of the text |
| `pnpm boundaries` | Walls between modules and apps, and the rules of the panels |
| `pnpm db:check-reversible` | Every migration can be taken back |
| `pnpm test` | See [Tests](/developers/quality/tests/) |
| `pnpm test:db` | The same, with the database |
| `pnpm test:anchor` | The outside copy of the audit log, on a storage server in Docker. Not part of `pnpm verify` |
| `pnpm docs:touched` | Pages of this guide that your change makes old |

## Inside `pnpm boundaries`

- A module imports only the `contracts` of another module.
- `domain` imports no framework and no database.
- Only a module's own files touch its tables. Raw SQL is only in checked places.
- A panel never imports the API or the other panel.
- A panel page sends every text it uses.
- An on/off state is a switch. A delete asks first.
- Only a short list of files may ask an AI model.

## Fix the usual messages

- **`module-internals-are-private`**: go through `contracts`, or let the other module listen to an event.
- **Prettier**: run `pnpm exec prettier --write` on your files.
- **Panel texts**: run `node scripts/check-panel-messages.mjs --write`.
- **A page of the guide is old**: correct it, or set `reviewed` to today when every sentence is still true.

Do not turn a rule off for one line to get on. If a rule is really wrong for your case, say so in the pull request, and change the rule there for everybody to see.

## Example

You add a field to an offer and show it in the seller panel. While you work:

```bash
pnpm typecheck
pnpm exec eslint apps/api/src/modules/catalog apps/seller/src/catalog
pnpm --filter @mondapac/api test own-offer
pnpm --filter @mondapac/seller test
```

At the end, once:

```bash
pnpm verify
```

## If something goes wrong

| You see | Look at |
| --- | --- |
| "JavaScript heap out of memory" | Close other programs. `node scripts/lint.mjs` checks in parts, a plain `eslint .` does not |
| Errors in files you did not touch | `pnpm install`, then `pnpm db:generate` |
| `db:check-reversible` cannot connect | PostgreSQL does not run |
