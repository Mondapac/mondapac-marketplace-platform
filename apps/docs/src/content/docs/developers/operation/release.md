---
title: Release steps
description: Bring a new version onto a server without a break, and go back when you must.
reviewed: 2026-12-31
sources:
  - docker-compose.prod.yml
  - scripts/deploy/Caddyfile
  - scripts/check-migrations-reversible.mjs
  - scripts/db/bootstrap-staging.sh
  - scripts/db/require-roles.sql
  - docs/process/speed-mode.md
---

A release brings what is on `main` to a server. The most important rule is the order: **database roles first, then tables, then API and worker, then the panels and the site.** The old program works with new tables, but a new page cannot work with an old API.

The commands are for the setup on [Production stack](/developers/operation/production-stack/).

## The day before

1. `main` is green in [CI](/developers/quality/ci/).
2. Read "Before the release" in each pull request that is new since the last time. Write one list in the right order: database roles, migrations, settings, switches.
3. Look for new variables in `.env.production.example` and `.env.example`, and write their values into `.env.production` on **both** computers. Without a required one, every `prod` command of the new version stops with "is missing a value". The release that gives the worker its own login needs `POSTGRES_WORKER_PASSWORD` and `POSTGRES_OPERATOR_PASSWORD`. Make each with `openssl rand -hex 24`. No two of the `POSTGRES_*_PASSWORD` values may be the same, the old ones included, or step 4 below stops. If you must change an old one, do not change `POSTGRES_API_PASSWORD`: the running API would lose the database until step 6.
   The operator commands of a server now run in a container of their own, which writes a log outside the database. A server without the outside copy of the audit log needs `OPERATOR_LOG=stderr` for them ([On a server](/developers/get-started/first-admin/#on-a-server)). The rule of the firewall gets the address of that container too (`docs/security/runbooks/subject-keys-kms.md`).
4. Choose a quiet hour, not the busiest one of the stores.
5. Tell the team who does it and who watches.

## The release

The commands below are long, so give them a short name first:

```bash
alias prod='docker compose --env-file .env.production -f docker-compose.prod.yml'
```

On a server with the [automatic backups](/developers/operation/backup/) the name must hold both files, on both computers. Without the second one, PostgreSQL stops handing over its changes:

```bash
alias prod='docker compose --env-file .env.production -f docker-compose.prod.yml -f docker-compose.backup.yml'
```

1. **Note the version that runs now:** the value of `IMAGE_TAG` in `.env.production` on the server. You need it to go back. Keep a copy of the files of that version too:

   ```bash
   (umask 077; tar czf before-$(date +%F-%H%M).tgz .env.production docker-compose*.yml server-config scripts)
   ```

   It holds secrets: delete it when the next release has run well.

2. **Make a backup** of the database, and check that the file is not empty. See [Backup and recovery](/developers/operation/backup/). With the automatic backups, `prod exec backup backup now` makes one, and `prod exec backup backup status` shows it.
3. **Build the new version on the computer with the repository.** Give it a new `IMAGE_TAG`, never one that was used before, and send the images to the registry. If `config/markets` changed, also write the Market file again, as on [Production stack](/developers/operation/production-stack/). The old version still runs:

   ```bash
   git pull --ff-only
   prod --profile migrate build
   prod --profile migrate push api migrate admin seller web
   ```

   With the automatic backups, also `prod push backup`: every image has the new `IMAGE_TAG`.

   Then, on the server, set the same `IMAGE_TAG` and run `prod --profile migrate pull`. A private registry asks for `docker login` first, on both computers. Do not copy the other files yet: they belong to the new version, and an old container that starts again would read them.

4. **Bring the database roles up to date**, when a pull request on your list says so. The first one is the release that gives the worker its own login. Skip this step for the others.

   Look that the new passwords are in `.env.production` of the server. Copy `docker-compose.prod.yml` and `scripts/db/bootstrap-staging.sh` to the server now. Then:

   ```bash
   prod stop worker
   prod up -d --no-build --wait postgres
   prod exec -T postgres sh -s < scripts/db/bootstrap-staging.sh
   ```

   The database starts again and is away for a few seconds. The worker stays off until step 6: emails and timed jobs wait, and nothing is lost. The last command ends with `COMMIT`; lines with `NOTICE` before it are normal. Running it again is safe, and it sets the passwords of the logins to those in `.env.production`.

5. **Migrate.** Read the output to the end. If it says that database roles do not exist, nothing was changed: do step 4. If a migration fails, stop here. The old API, the panels and the site go on. If you did step 4, the worker is off, so no emails, timed jobs or seals: follow "Go back" below to start the old one, and do not start the new one:

   ```bash
   prod run --rm migrate
   ```

6. **Copy the other files that changed** to the server: `docker-compose.prod.yml`, `scripts/deploy/Caddyfile`, `server-config`, with the automatic backups also `docker-compose.backup.yml` and `scripts/backup/archive-wal.sh`, and new values in `.env.production`. Then **start the API and the worker.** Wait until `prod ps` says that `api` is `healthy` and the log of the worker says `worker.started`. Never leave an old worker beside a new API for long:

   ```bash
   prod up -d --no-build api worker
   ```

7. **Start the panels and the site**, and then the proxy again, because it reads its file only when it starts:

   ```bash
   prod up -d --no-build
   prod up -d --no-build --force-recreate proxy
   ```

8. **Look.** Open the home page, a product and the cart. Sign in to both panels. Open an order. Watch `prod logs -f api` for a quarter of an hour.
9. **Set the switches** from your list, one after the other. A new feature is off until somebody turns it on.

The worker stops politely: it finishes what it has begun, for up to ten seconds. What is not finished is done again later.

## Go back

First ask whether you can turn the feature off instead. A switch is faster and safer than an old version.

1. Keep a copy of the present `.env.production`. Then put back all files of the old version, with the old `IMAGE_TAG` in them: `tar xzf before-<time>.tgz`. If you made a new secret, password or key since then, write it into the old file again.
2. Only when the old version is from **before the worker had its own login**: its worker signs in as the API. Give this login what the worker needs, before you start it:

   ```bash
   prod exec -T postgres psql -U postgres -d mondapac \
     -c 'GRANT INSERT ON platform.audit_log_seal, platform.audit_chain_checkpoint TO mondapac_app' \
     -c 'ALTER ROLE mondapac_api RESET transaction_timeout'
   ```

   Until you are on the new version again, the API could write seals too. So do not stay here long. On the way to the new version, do this right after `prod stop worker` in step 4 of the release, or the new API refuses to start:

   ```bash
   prod exec -T postgres psql -U postgres -d mondapac \
     -c 'REVOKE INSERT ON platform.audit_log_seal, platform.audit_chain_checkpoint FROM mondapac_app'
   ```

3. Start the panels and the site first:

   ```bash
   prod up -d --no-build --no-deps admin seller web
   prod up -d --no-build api worker
   prod up -d --no-build --force-recreate proxy
   ```

4. **Leave the tables as they are.** They were made so that the old program can use them.
5. Take a migration back only when it is the cause, and only the newest one first. Its `down.sql` can delete a column with everything in it. Two people decide this, and a backup comes first.

## Example

The new version has a migration for reviews and a new page in the admin panel.

- 06:00 backup, build
- 06:20 migration, one second
- 06:22 API and worker. `ready` answers
- 06:25 admin panel. The new page opens
- 06:40 nothing unusual in the log
- 07:00 an admin turns the feature on for a test

If the admin panel had come first, its new page would have asked an old API and shown an error.

## If something goes wrong

| You see | What to do |
| --- | --- |
| "The database role was refused by the start-up self-check" | The words after it say why. `worker_group_missing`: the worker has the login of the API, or step 4 was not done. `audit_seal_insert`: the API may still write seals, so step 5 was not done, or the right was given back to go to an old version. `role_timeouts`: do step 4 |
| A migration waits and does nothing | A long query holds the table. Find it before you stop anything |
| A migration failed half way | Do not start it again. Read what it did, correct it, and ask the database designer |
| `/health/ready` answers `503` | The API does not reach the database |
| Many errors only in the panel | It is newer than the API. Start the API of the same version |
