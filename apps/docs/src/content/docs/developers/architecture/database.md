---
title: Database, roles and migrations
description: How the tables are owned, who may touch them, and how to change them safely.
reviewed: 2026-12-31
sources:
  - scripts/db/bootstrap-dev.sql
  - scripts/db/require-roles.sql
  - scripts/migrate-dev.mjs
  - scripts/check-migrations-reversible.mjs
  - apps/api/src/platform/unit-of-work/**
  - apps/api/src/check-database-role.ts
---

There is one PostgreSQL 17 database. Every module has its own schema in it, and only that module reads and writes there. This page is for a developer who adds a table or a column.

## The database roles

- **`mondapac_migrator`** owns the tables and changes them. You set it in `MIGRATION_DATABASE_URL`.
- **`mondapac_api`** is the login of the API and the photo worker. You set it in `DATABASE_URL`.
- **`mondapac_worker_login`** is the login of the worker. Each program gets one address, its own, as `DATABASE_URL`. On your computer the file `.env` holds the worker's as `WORKER_DATABASE_URL`, and the worker takes it from there.
- **`mondapac_app`** is the group that holds the rights of the program. It has no login.
- **`mondapac_worker`** is the group of the worker. It has the rights of `mondapac_app`, and it alone may add to the seals of the audit log. So an API that somebody took over cannot forge a seal.
- **`mondapac_operator_login`** is the login of the [operator commands](/developers/get-started/first-admin/#on-a-server) on a server. Its group `mondapac_operator` alone may open a new chain of the audit log. It cannot write a seal.

The program reads and writes rows. It cannot change a table, and on the audit log it can only add. At the start it checks its own role, and it stops when the role is another one: also when one program has the login of another. It also stops when it finds `MIGRATION_DATABASE_URL` or `WORKER_DATABASE_URL` in its environment, because no program may hold the rights of another.

PostgreSQL ends every transaction of these logins after 40 seconds. A timed job may run longer: its lock switches the limit off for itself. The limit guards against our own mistakes, such as a program that hangs. It does not stop an attacker, because every login may change it for its own connection. A row that such a connection adds too late is found by the check of the audit log.

On your computer, `docker compose up -d` makes the roles. If your local database is older than the roles, delete it with `docker compose down -v` and start again. This deletes your local data. If only the rules of the roles changed, run `pnpm db:bootstrap` once, and then `pnpm db:migrate`. It is safe to run again.

## Add a column, step by step

Example: `reviews` gets a column for the language of a review.

1. Change the file of the module: `prisma/schema/reviews.prisma`.
2. Make the migration. Always give it a name:

   ```bash
   pnpm db:migrate:dev --name review-language
   ```

3. Read the SQL it wrote, in `prisma/migrations`. Correct it by hand when a check or an index is missing.

   A new column needs no new rights when the program already has them for the whole table. A **new table** has none, so add them at the end:

   ```sql
   GRANT SELECT, INSERT ON TABLE "legal"."seller_acceptances" TO "mondapac_app";
   ```

   Give only what the program needs. This table only grows, so there is no `UPDATE` and no `DELETE`.
4. Write `down.sql` in the same folder. It takes the change back, for example:

   ```sql
   DROP TABLE "legal"."seller_acceptances";
   ```

5. Add the column to `apps/api/test/db/expected-privileges.ts`. This list says what the program may do with each column.
6. Check the way up, down and up again. This uses a database of its own and deletes it afterwards:

   ```bash
   pnpm db:check-reversible
   ```

7. Run the database tests of your module. See [Tests](/developers/quality/tests/).

Our database designer looks at every change of the tables before it is merged.

## When yours must go on top

Your branch has a migration, and `main` has a newer one that changes the same table. If yours is not merged yet:

1. Take `main` into your branch.
2. Keep the SQL you wrote by hand, then delete the folder of **your** migration, never one from `main`.
3. Bring your local database to the state of `main`. The simplest way is an empty one, see [Problems and fixes](/developers/get-started/problems/).
4. Run `pnpm db:migrate:dev --name …` again. The new one has a higher number.
5. Put your own SQL and `down.sql` back, and run `pnpm db:check-reversible`.

## Rules for migrations

- A migration that is on `main` is never edited. Write a new one.
- Take `main` in before the merge. If another migration there touches the same table, make yours again on top of it.
- Two migrations that have nothing in common may be merged in any order.
- The old program still runs while the new one starts. So add first, use it in the next release, and remove only when nothing reads the old column.
- Keep a long lock away from a large table. Add a check as `NOT VALID` first, and validate it after that.

## One action, one transaction

A use case that writes runs in a **unit of work**. Everything in it is saved together, also its events. If the use case answers with an error, nothing is saved.

- If the database refuses because two people changed the same thing, the unit runs again, a few times. After that the caller gets `409` with `conflict.retry`.
- If the row changed since the person read it, the answer is `409` with `conflict.stale`. The page asks to load it again.
- A unit inside a unit is refused.
- A use case that only reads opens no transaction, and a write in it is refused.
- Never call Stripe or a courier inside a unit. Save first, then call, then save the answer.

## Every query names the Market

Almost every table has `market_id`. A guard looks at each query and refuses one that forgets it. Raw SQL is refused too, unless it is on the short list of checked statements. This keeps the rows of one country away from another, also when a developer makes a mistake.

## Redis

Redis only counts requests for the busiest public endpoints. No business data is in it. If it is away, the API counts in its own memory and writes `rate-limit.store-degraded` in the log.

## If something goes wrong

| You see | Look at |
| --- | --- |
| "The database role was refused by the start-up self-check" | `DATABASE_URL`, then `pnpm db:bootstrap` |
| "nothing was migrated: the database roles … do not exist yet" | Run `pnpm db:bootstrap`, then `pnpm db:migrate` again. Nothing was changed |
| `permission denied for table` | The migration has no `GRANT` for `mondapac_app` |
| The privileges test fails | The new column is not in `expected-privileges.ts` |
| A query is refused because of the Market | The `where` has no `marketId` |
| `db:check-reversible` finds a difference | `down.sql` does not take everything back |
