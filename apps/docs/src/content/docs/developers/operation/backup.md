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

3. Copy `docker-compose.backup.yml` and `scripts/backup/archive-wal.sh` to the folder on the server, and fill in the `BACKUP_` lines of `.env.production`.
4. Start. PostgreSQL starts again once, so the site is away for some seconds:

   ```bash
   docker compose --env-file .env.production -f docker-compose.prod.yml -f docker-compose.backup.yml up -d --no-build
   ```

5. From now on name **both files in every command** on this server. With only the first one, PostgreSQL stops handing over its changes, and the alarm rings.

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
| The log | `dc logs backup` |

## Bring it back, in an emergency

Two people do this together. One acts, and one reads the steps aloud and writes them down.

1. Stop everything that writes, and the backup:

   ```bash
   dc stop proxy web seller admin worker api backup postgres
   ```

2. Decide the moment. After a mistake, take the last minute before it. After a lost server, take the newest state.
3. Write a **new** name into `.env.production`. The restore fills this new place, and the old database stays as it is. You will need it in step 7:

   ```bash
   POSTGRES_DATA_VOLUME=mondapac-restored-2027-01-31
   ```

4. Restore. Give the moment with its time zone, or write `--latest`:

   ```bash
   dc run --rm restore --to 2027-01-31T14:05:00+10:00
   ```

   It ends with `restore.finished` after it read the whole database once. If it stops with an error, the new place is empty again, and you can try another moment. On a new server you first install as usual, without step 3 there. If the storage holds more than one database, the command shows their numbers: add `--system` with the right one.

5. Start the database, the API and the admin panel. Keep the buyer site and the seller panel closed, and the worker stopped:

   ```bash
   dc up -d --no-build postgres backup api admin
   ```

   The admin panel needs the proxy. Start it with `dc up -d --no-build --no-deps proxy`: the other two names show an error, and that is right for now.

6. Compare payments, refunds **and transfers to stores** with Stripe before you start the worker. Our database does not know what happened after the moment you chose, so money could be sent a second time.
7. Everything that was taken away or stopped since that moment is back. Use the old database to make a list, and do each one again:
   - blocked accounts, suspended stores, **payout holds** and emergency stops
   - old roles, marketing consent and removed keys
   - all sessions: end them. Old passwords and old two-step codes work again too, so reset those that were changed because of an incident
   - erased accounts: ask for the deletion again. It finishes only after the waiting time and with the worker running, so tell the owner
8. Look at the payout holds once more, then start the worker. It will send events and emails that were waiting, perhaps a second time. Open the site and the seller panel last, with `dc up -d --no-build`.
9. Make a full backup: `dc exec backup backup now`. Leave the line of step 3 in `.env.production`: without it the old database starts again. Delete the old volume only when nobody needs it any more.

### The files

Pictures and documents are not part of the database. If files were deleted, S3 still has them for 35 days as older versions: in the console, switch on **Show versions** and delete the *delete marker* of a file to bring it back. A row that names a missing file shows an empty picture.

## One copy by hand

The online demo runs without the automatic backups. For one copy, for example before an update:

```bash
umask 077
sudo install -d -m 700 -o "$USER" /var/backups/mondapac
docker compose --env-file .env.production -f docker-compose.prod.yml exec -T postgres \
  pg_dump -U postgres -Fc mondapac > /var/backups/mondapac/mondapac-2026-12-31.dump
```

- Look at the size of the file. An empty one is no backup.
- Never save it in the folder of the repository. The repository is public, and one careless commit would publish everything.
- Encrypt it, store it in another place than the server, and delete the plain file. A dump holds personal data.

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

Then change the name of the database at the end of `DATABASE_URL` and `MIGRATION_DATABASE_URL` in `docker-compose.prod.yml`. Steps 5 to 8 above hold here too.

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
| `backup-too-old` | No full backup for 26 hours | Look for `backup.failed` in the log |
| `changes-not-sent` | The storage was not reached for 15 minutes | Look for `backup.sending-failed`: the key, the bucket, the address of the server |
| `archiving-off` | PostgreSQL was started without the second file | Start again with both files |
| `archiving-stuck` | PostgreSQL cannot hand over its changes | Free disk space, then `dc logs postgres` |
| `database-not-reached` | PostgreSQL does not answer | `dc ps` and `dc logs postgres` |
| `no-restore-drill-yet`, `restore-drill-too-old` | The monthly test did not pass | Look for `drill.failed`. Until it passes, treat the backups as broken |

While the storage is away, the changes wait on the disk of the server. Nothing is lost, but the disk fills.
