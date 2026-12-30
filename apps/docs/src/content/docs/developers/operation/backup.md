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
umask 077
sudo install -d -m 700 -o "$USER" /var/backups/mondapac
docker compose --env-file .env.production -f docker-compose.prod.yml exec -T postgres \
  pg_dump -U postgres -Fc mondapac > /var/backups/mondapac/mondapac-2026-12-30.dump
```

- Look at the size of the file. An empty one is no backup.
- Never save it in the folder of the repository. The repository is public, and one careless commit would publish everything.
- Encrypt it at once, store it in another place than the server, and delete the plain file.
- Keep several days, and delete old ones by a rule. A dump holds personal data.
- Save the database and the files at about the same time, so that no row names a file that is missing.

## Bring it back, as a test

A backup that nobody has ever brought back is only a hope. Try it each quarter, in an **empty test database**, never over a running one. Do this on a server that is protected like the real one, never on your own computer.

1. Make an empty database beside the real one. The roles are there already, because they belong to the whole PostgreSQL server:

   ```bash
   docker compose --env-file .env.production -f docker-compose.prod.yml exec postgres \
     createdb -U postgres -O mondapac_migrator mondapac_restore
   ```

2. Load the dump:

   ```bash
   docker compose --env-file .env.production -f docker-compose.prod.yml exec -T postgres \
     pg_restore -U postgres -d mondapac_restore --exit-on-error \
     < /var/backups/mondapac/mondapac-2026-12-30.dump
   ```

3. Count the orders and look at the newest one. How many minutes are missing?

   ```bash
   docker compose --env-file .env.production -f docker-compose.prod.yml exec postgres \
     psql -U postgres -d mondapac_restore -c 'select count(*), max(created_at) from ordering.orders'
   ```

4. Write down how long it took. That is your real answer to "how long are we away?".
5. Delete the test database on the same day: `dropdb -U postgres mondapac_restore` in the same way. Read the name twice before you press Enter.

Do not start a worker on the test database. It would send real emails.

## Bring it back, in an emergency

1. Stop the API and the worker, so that nothing new is written.
2. Keep the broken database. Do not write over it: you may still need it.
3. Load the last good backup into a **new** database, as in the test above. Then change the name of the database at the end of `DATABASE_URL` and `MIGRATION_DATABASE_URL`. In the staging setup both are written in `docker-compose.prod.yml`. Give the new database the same rights as the old one, with `psql -U postgres`:

   ```sql
   REVOKE ALL ON DATABASE mondapac_restore FROM PUBLIC;
   GRANT CONNECT ON DATABASE mondapac_restore TO mondapac_app;
   ```

4. Compare payments, refunds **and transfers to stores** with Stripe before you start the worker. Our database does not know what happened after the backup, so money could be sent a second time.
5. Start the API and the admin panel. Keep the buyer site and the seller panel closed, and the worker stopped. Everything that was taken away or stopped since the backup is back. Use the broken database to make a list, and do each one again:
   - blocked accounts, suspended stores, **payout holds** and emergency stops
   - old roles, marketing consent and removed keys
   - all sessions: end them. Old passwords and old two-step codes work again too, so reset those that were changed because of an incident
   - erased accounts: ask for the deletion again. It finishes only after the waiting time and with the worker running, so tell the owner
6. Look at the payout holds once more, then start the worker. It will send events and emails that were waiting, perhaps a second time. Open the site and the seller panel last.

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
