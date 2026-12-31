---
title: Backup and recovery
description: How the automatic backups work, how to switch them on, and how to bring the platform back.
reviewed: 2026-12-31
offByDefault:
  switch: Automatic backups
  where: docker-compose.backup.yml, named in every docker compose command of the server
  before:
    - The two buckets, the user, the alarm and the key of docs/security/runbooks/server-backups.md exist in AWS
    - The free disk space of the server is at least twice the size of the database
sources:
  - docker-compose.prod.yml
  - docker-compose.backup.yml
  - scripts/backup/**
  - apps/api/src/platform/subject-keys/subject-key-service.ts
  - docs/security/runbooks/subject-keys-kms.md
  - docs/security/runbooks/server-backups.md
---

A server can lose everything in one second: a broken disk, a wrong command, a break-in. This page says what is saved, how, and how to bring it back.

## What is saved

| What | How | If it is lost |
| --- | --- | --- |
| PostgreSQL | The automatic backups of this page | Orders, money, accounts: everything |
| The files | Older versions in their S3 bucket, for 35 days | Pictures and certificates |
| The key in KMS | Nobody may delete it | Personal data can never be read again |
| `.env.production` and `server-config` | By hand, in the password store of the company | No restore works without them |

Two secrets are **not** in the backup, and a restored database needs them: the key in KMS (`SUBJECT_KEY_KMS_KEY_ARN` names it) and `STACK_SECRET` in `.env.production`. Keep both the same after a loss. Only after a break-in `STACK_SECRET` gets a new value.

Redis needs no backup. Neither do the images: they are built from the code.

## How the automatic backups work

- **Every change, at once.** PostgreSQL writes each change into a log first. Each piece of this log goes to the storage, at least once a minute while something changes. So a lost server costs about a minute or two.
- **Each night, everything.** At two in the morning in Brisbane the whole database is copied.
- **Outside the server.** The copies are in a bucket of their own. The server can add to it but not delete from it, and for 30 days nobody can. After 35 days they go away by themselves.
- **Each month, a real test.** The newest backup is restored beside the live database, closed to everybody. Every table and index is read. Then it is deleted.
- **An alarm that waits for silence.** While all is well, the container writes `backup.healthy` every five minutes. When this word is missing for half an hour, AWS sends an email. So the alarm also rings when the whole server is off.

## Switch it on

1. Make what `docs/security/runbooks/server-backups.md` lists in AWS.
2. Build and send the image, on the computer with the repository:

   ```bash
   docker compose --env-file .env.production -f docker-compose.prod.yml -f docker-compose.backup.yml build backup
   docker compose --env-file .env.production -f docker-compose.prod.yml -f docker-compose.backup.yml push backup
   ```

3. Copy `docker-compose.backup.yml` and `scripts/backup/archive-wal.sh` to the folder on the server. Give the second one the right to run (`chmod 755`), and fill in the `BACKUP_` lines of `.env.production`.
4. Start. PostgreSQL starts again once, so the site is away for some seconds:

   ```bash
   docker compose --env-file .env.production -f docker-compose.prod.yml -f docker-compose.backup.yml up -d --no-build
   ```

5. From now on name **both files in every command** on this server, also in the commands of [Release and go back](/developers/operation/release/). With only the first one, PostgreSQL stops handing over its changes. The alarm rings, and when both files are back a full backup starts by itself.

The first full backup and the first test start at once.

## Look at it

In all commands below, `dc` stands for the long beginning. Type this once in your window:

```bash
alias dc='docker compose --env-file .env.production -f docker-compose.prod.yml -f docker-compose.backup.yml'
```

| You want | Command |
| --- | --- |
| How it stands: the last backup, the last test, what is wrong | `dc exec backup backup status` |
| All stored backups | `dc exec backup backup list` |
| A full backup now, for example before an update | `dc exec backup backup now` |
| A test now | `dc exec backup backup drill` |
| Wait until everything that was handed over is stored | `dc exec backup backup flush` |
| The log | `dc logs backup` |

The admin panel shows the same without the server: [Audit Logs, Backups](/admin/audit-logs/backups/). The container writes there how it stands and each finished run. It cannot start anything from the panel. A copy of this database on another server brings the old report along, and the page says **No report** there. Empty `security.backup_status` and `security.backup_runs` on that copy.

## Bring it back, in an emergency

Two people do this together. One acts, and one reads the steps aloud and writes them down. Was it a break-in? Then read [After a break-in](#after-a-break-in) first.

1. Stop the apps, then the database, and let the last changes go out. Keep this order: the last minute before the mistake may still be on its way.

   ```bash
   dc stop proxy web seller admin worker api
   dc stop postgres
   dc exec backup backup flush
   dc exec backup backup list
   dc stop backup
   ```

2. Decide the moment. After a mistake, take the last minute before it.
3. Write a **new** name into `.env.production`. The restore fills this new place, and the old database stays as it is. You will need it in step 7:

   ```bash
   POSTGRES_DATA_VOLUME=mondapac-restored-2027-01-31
   ```

4. Restore. Give the moment with its time zone, or write `--latest` for the newest state:

   ```bash
   dc run --rm restore --to 2027-01-31T14:05:00+10:00
   ```

   It ends with `restore.finished` after it read the whole database once. If it stops with an error, the new place is empty again, and you can try another moment.

   The storage may hold more than one database, because each restored one gets a name of its own. The command then shows them all and asks for one: add `--database` with its name. Usually that is the last one in the list. A very small one is an empty database of a new server.

5. Bring the database up to the version of the program, **roles first, then tables**. Both are safe to run when nothing is missing:

   ```bash
   dc up -d --no-build --wait postgres
   dc exec -T postgres sh -s < scripts/db/bootstrap-staging.sh
   dc run --rm migrate
   ```

   Then start the API and the admin panel. Keep the buyer site and the seller panel closed, and the **worker stopped until step 9**:

   ```bash
   dc up -d --no-build backup api admin
   dc up -d --no-build --no-deps proxy
   ```

   The other two names show an error, and that is right for now. A first full backup of the restored database starts by itself. Until it is finished, the alarm may ring.

6. Compare payments, refunds **and transfers to stores** with Stripe before you start the worker. Our database does not know what happened after the moment you chose, so money could be sent a second time.
7. Everything that was taken away or stopped since that moment is back. Open the old database beside the new one, with no way to the outside. The name is the old volume, `mondapac-staging_postgres-data` if there was no restore before:

   ```bash
   docker run -d --rm --name old-database --network none \
     -v mondapac-staging_postgres-data:/var/lib/postgresql/data mirror.gcr.io/library/postgres:17-alpine
   docker exec -it old-database psql -U postgres -d mondapac
   docker stop old-database
   ```

   Make a list, and do each one again in the new one:
   - blocked accounts, suspended stores, **payout holds** and emergency stops
   - old roles, marketing consent and removed keys
   - all sessions: end them. Old passwords and old two-step codes work again too, so reset those that were changed because of an incident
   - erased accounts: ask for the deletion again. It finishes only after the waiting time and with the worker running, so tell the owner
8. Only with the [outside copy of the audit log](/developers/operation/audit-copy/): open a new part of its chain, for each Market. The restored log is older than its copy, and a worker that starts before this makes a mess that cannot be cleaned. Take the numbers from the last line `backup.audit` before the loss, in the log group `mondapac-backup`:

   ```bash
   dc run --rm operator node dist/operator.js audit-chain-new-epoch --market AU --reason restore \
     --backup-head <epoch>:<chainSeq>:<chainHash> --operator <your name>
   ```

   It must answer `opened`. `lost` in the answer names the rows of the audit log that are gone. Save them from the old database, as `docs/security/runbooks/audit-recovery.md` says.
9. Wait until `dc logs backup` shows `backup.finished`: before that, a second loss would take these changes again. Look at the payout holds once more, then start the worker. It will send events and emails that were waiting, perhaps a second time. With the outside copy of the audit log, also do step 3 of section 4 of `docs/security/runbooks/audit-recovery.md`, the full check. Open the site and the seller panel last, with `dc up -d --no-build`. Steps 4 and 5 of that section, the alarm and the alert, can take a day and come after.
10. Leave the line of step 3 in `.env.production`: without it the old database starts again. Delete the old volume **within 35 days**, with `docker volume rm`. It still holds the data of people whose account was erased.

### On a new server

The old server is gone. Do **not** start the platform on the new one before the restore.

1. Install Docker, copy the files as in steps 3 to 5 of [Production stack](/developers/operation/production-stack/), and also `docker-compose.backup.yml` and `scripts/backup/archive-wal.sh`, and bring `.env.production` and `server-config` from the password store. Use this saved file, with the same `STACK_SECRET` and the same KMS key. Never make new ones here.
2. Change the address of the server in the rule of the backup key, or the storage refuses it (`docs/security/runbooks/server-backups.md`, step 3). Point the four public names at the new server.
3. Get the images: `dc --profile migrate --profile restore pull`.
4. Restore the newest state: `dc run --rm restore --latest`. If it asks for a database, take the one that was in use.
5. Go on with step 5 above. The list of step 7 is not possible without the old database: use Stripe, the emails and what people remember.

### After a break-in

Somebody else had the server. They could not delete the backups, but they could add files, also under the names of old ones. So the newest state is **not** to be trusted.

1. Delete the key of the backup user at AWS, and suspend the lifecycle rule of the backup bucket. S3 keeps the older versions only until that rule removes them, about 30 days after they were made: a break-in must be noticed in this time.
2. An administrator of the AWS account copies the versions **from before the break-in** into a new bucket. Make a new backup user for it, and write the new bucket and key into `.env.production`.
3. Restore on a new, clean server from the new bucket, with `--to` and a moment before the break-in. Never with `--latest`.
4. Replace every secret in `.env.production`. For `STACK_SECRET`, [Configuration](/developers/operation/configuration/) says what stops working then. A restore brings back the old passwords of the database too, so set them again with `ALTER ROLE mondapac_api PASSWORD '...'`, and the same for `mondapac_worker_login`, `mondapac_operator_login`, `mondapac_migrator` and `postgres`.
5. Follow `docs/security/runbooks/customer-data-breach.md`.

### The files

Pictures and documents are not part of the database. If files were deleted, S3 still has them for 35 days as older versions: in the console, switch on **Show versions** and delete the *delete marker* of a file to bring it back. A row that names a missing file shows an empty picture.

## One copy by hand

This is for a server **without** the automatic backups, such as the online demo. For one copy, for example before an update:

```bash
umask 077
sudo install -d -m 700 -o "$USER" /var/backups/mondapac
docker compose --env-file .env.production -f docker-compose.prod.yml exec -T postgres \
  pg_dump -U postgres -Fc mondapac > /var/backups/mondapac/mondapac-2026-12-31.dump
```

- Look at the size of the file. An empty one is no backup.
- Never save it in the folder of the repository. The repository is public, and one careless commit would publish everything.
- Encrypt it, store it in another place than the server, and delete the plain file. A dump holds personal data, so delete every copy within 35 days.

To load it, make a new database, load the dump, and give it the same rights as the old one:

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml exec postgres \
  createdb -U postgres -O mondapac_migrator mondapac_restore
docker compose --env-file .env.production -f docker-compose.prod.yml exec -T postgres \
  pg_restore -U postgres -d mondapac_restore --exit-on-error \
  < /var/backups/mondapac/mondapac-2026-12-31.dump
docker compose --env-file .env.production -f docker-compose.prod.yml exec postgres \
  psql -U postgres -c 'REVOKE ALL ON DATABASE mondapac_restore FROM PUBLIC' \
  -c 'GRANT CONNECT ON DATABASE mondapac_restore TO mondapac_app'
```

Then change the name of the database at the end of both `DATABASE_URL` lines and of `MIGRATION_DATABASE_URL` in `docker-compose.prod.yml`. If `pg_restore` says that the role `mondapac_worker` does not exist, make the roles first, with step 4 of [Release steps](/developers/operation/release/). Steps 5 to 9 above hold here too. The automatic backups look only at the database with the name `mondapac`: before you switch them on, give this one that name.

## Never do this

- Do not start a worker on a test copy. It would send real emails.
- Do not load a backup of one server into another stack. The keys do not fit, so personal data cannot be read, and real people could get emails from a test.
- Do not test with real data on your own computer. To try a change of the backups themselves, use `scripts/backup/try/try.sh`: it has invented data and a stand-in for S3.
- Do not switch the server off for more than a month before you suspend the lifecycle rule of the backup bucket. The rule deletes by age, also the last backup.
- Do not go to a new main version of PostgreSQL by changing the number in the compose file. Neither the data folder nor a backup opens with another main version.

## Example

On Tuesday at 14:10 somebody deletes many products by mistake. The team stops the site and restores to 14:09. The old database shows three orders from after 14:09. Stripe has their payments, so the team writes to these three buyers.

## If something goes wrong

| You see in `problems` | It means | Do this |
| --- | --- | --- |
| `no-backup-yet` | The first full backup is not finished | Wait. If it stays, look for `backup.failed` in the log |
| `backup-too-old` | No full backup for 30 hours | Look for `backup.failed` in the log |
| `backup-not-in-storage` | The storage does not show the last backup, or did not answer | Look for `backup.storage-not-read`. If it is really gone, treat it as an incident |
| `changes-missing` | A piece of the changes was never handed over | A full backup starts by itself and closes the gap. A moment inside the gap cannot be restored |
| `changes-not-sent` | The storage was not reached for 15 minutes | Look for `backup.sending-failed`: the key, the bucket, the address of the server |
| `archiving-off` | PostgreSQL was started without the second file | Start again with both files |
| `archiving-stuck` | PostgreSQL cannot hand over its changes | Free disk space, then `dc logs postgres` |
| `changes-not-sent` after the server came back from a copy of its disk | The copy uses the name of the old database, and the storage refuses it | Give it a new name, [see below](#after-a-copy-of-the-disk) |
| No `service.started`, but `backup.waiting-for-name` in the log | PostgreSQL cannot run `archive-wal.sh` | Give the file the right to run, then `dc logs postgres` |
| `database-not-reached` | PostgreSQL does not answer | `dc ps` and `dc logs postgres` |
| `restore-drill-failed`, `no-restore-drill-yet`, `restore-drill-too-old` | The test did not pass. It is tried again each hour | Look for `drill.failed`. Until it passes, treat the backups as broken |

### After a copy of the disk

Did the server come back from a snapshot of its disk? Then the storage already has other changes under the same name. Take the old name away. PostgreSQL then makes a new one, and a full backup starts by itself:

```bash
dc stop postgres
dc run --rm --no-deps --entrypoint sh postgres -c 'cd /var/lib/postgresql/data &&
  name=$(cat mondapac_backup_name) && rm -rf "/var/run/postgresql/wal-spool/${name:?}" && rm mondapac_backup_name'
dc up -d --no-build postgres backup
```

### When the storage is away

While the storage is away, the changes wait on the disk of the server. Nothing is lost, but the disk fills.
