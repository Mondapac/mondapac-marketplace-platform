---
title: Backup and recovery
description: What must be saved, how to save it, and how to bring it back and prove that it works.
reviewed: 2026-12-30
sources:
  - docker-compose.prod.yml
  - apps/api/src/platform/subject-keys/subject-key-service.ts
  - docs/security/runbooks/subject-keys-kms.md
---

Nothing in the repository makes a backup by itself. The person who runs a server sets it up. This page says what belongs in it and how to test it.

## What to save

| What | How | If it is lost |
| --- | --- | --- |
| PostgreSQL | A daily dump, or the snapshots of the provider | Orders, money, accounts: everything |
| The files | Versions and a copy of the S3 bucket | Pictures and certificates |
| The keys in KMS | Protect them from deletion | Personal data can never be read again |
| The environment and Market files | In your store for secrets | You can enter them again, slowly |

Redis needs no backup. Neither do the images: they are built from the code.

## Save the database

For the setup on [Production stack](/developers/operation/production-stack/):

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml exec -T postgres \
  pg_dump -U postgres -Fc mondapac > mondapac-2026-12-30.dump
```

- Look at the size of the file. An empty one is no backup.
- Encrypt it and store it in another place than the server.
- Keep several days, and delete old ones by a rule. A dump holds personal data.
- Save the database and the files at about the same time, so that no row names a file that is missing.

## Bring it back, as a test

A backup that nobody has ever brought back is only a hope. Try it each quarter, in an **empty test database**, never over a running one.

1. Make an empty database with the three roles. See [Database, roles and migrations](/developers/architecture/database/).
2. Load the dump:

   ```bash
   docker compose exec -T postgres pg_restore -U postgres -d mondapac_restore --exit-on-error < mondapac-2026-12-30.dump
   ```

3. Count the orders and look at the newest one. How many minutes are missing?
4. Check the audit log, as on [Monitoring and logs](/developers/operation/monitoring/).
5. Write down how long it took. That is your real answer to "how long are we away?".
6. Delete the test database.

## Bring it back, in an emergency

1. Stop the API and the worker, so that nothing new is written.
2. Keep the broken database. Do not write over it: you may still need it.
3. Load the last good backup into a **new** database, and point the program to it.
4. Compare with Stripe what happened after the backup. Payments may exist there that our database does not know.
5. Accounts erased since the backup are back. Erase them again before the shop opens.
6. Start the API, look, and only then start the worker. It will send events and emails that were waiting, perhaps a second time.

Two people do this together. One acts, and one reads the steps aloud and writes them down.

## Never do this

- Do not load a dump of one server into another one. The keys do not fit, so personal data cannot be read, and real people could get emails from a test.
- Do not test with real data on your own computer.
- Do not delete a key in KMS because it "looks unused".

## Example

On Tuesday at 14:10 somebody deletes a table by mistake. The last dump is from 03:00. You load it into a new database and see that 41 orders are missing. Stripe has the payments of 38. The team writes to these buyers. After that you decide to use a provider that can go back to any minute.

## If something goes wrong

| You see | Look at |
| --- | --- |
| `role "mondapac_app" does not exist` | Make the roles first |
| Names show as unreadable | The database is with the wrong KMS key |
| Pictures are missing | The files are older than the database |
