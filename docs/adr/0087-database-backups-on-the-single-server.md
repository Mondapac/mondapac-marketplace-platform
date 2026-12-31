# ADR-0087: Database Backups on the Single Server

**Status:** Accepted, 2026-12-31 (the owner ordered automatic backups, off in the online demo).
**Relates to:** ADR-0009 decision 6 (erasure and backup retention), ADR-0003, `docker-compose.prod.yml`.

## Context
- The first real start runs on one computer with PostgreSQL in a container. Nothing made a backup.
- The technical spec asks to lose no more than five minutes of changes. A nightly dump loses a day.
- Whoever takes over the server must not be able to destroy the backups too.

## Decision
1. **WAL-G, with the change log.** PostgreSQL hands over each finished piece of its change log (WAL), at least
   once a minute while something changes; a full backup follows each night. A restore can go to any moment.
2. **A container of its own, off by default.** `docker-compose.backup.yml` is a second file; without it nothing
   changes. The container reaches the database only through its socket, is on no network of the apps, and
   holds the only key of the storage. PostgreSQL's container needs no key and no way to the internet.
3. **Another bucket, add only.** The key can add and read. Nothing in the code deletes; the rules of the bucket do,
   after 35 days, and Object Lock refuses it earlier, to everybody. A backup needs only changes that are newer
   than itself, so deleting by age never breaks a backup that is still there.
4. **Silence is the alarm.** `backup.healthy` is logged every five minutes while all is well. An alarm outside the
   server rings when it is missing, so it also rings when the whole server is gone.
5. **A restore is proved each month** by the same code a real restore uses: the newest backup and every change
   since, in a closed database beside the live one, read completely by `pg_amcheck`.
6. **A restore never writes over a database.** It fills a new volume.
7. **Each database has its own folder in the storage, and a restored one is a new database.** Its name is a file in
   the data folder. PostgreSQL numbers the changes of a restored database so that a second restore could take the
   wrong branch, or collide with the first. With a folder of its own there are no branches. The restored database
   makes a full backup at once.
8. **What cannot be proved is not healthy.** A gap in the change log, a failed drill or a backup the storage does not
   list stops `backup.healthy`.
9. **The admin panel shows, it never acts.** The container writes its state and each finished run into two tables of
   `security` through the socket. The API only reads them, and no page starts a backup or a restore. The panel is
   not the alarm: it is on the same server.

## Consequences
- Data counts as erased about 38 days after its deletion: 35 days, one day for old versions, and S3 works by whole days (ADR-0009 decision 6).
- A drill needs free disk space of 1.5 times the database.
- While the server is off for longer than 35 days, the rules of the bucket delete every backup: suspend them first.
- Whoever takes over the server can still add files under old names. The older versions stay, and only an
  administrator of the AWS account can reach them: the page has the steps after a break-in.
- When the storage cannot be reached, the pieces wait on the server's disk. The alarm rings after 15 minutes.

## Alternatives considered
- **A nightly `pg_dump`:** loses up to a day. It stays the simple way before an update.
- **pgBackRest:** as good, but it was archived in April 2026 and its future was still being settled.
- **RDS with its own backups:** the owner chose one server for its cost. It replaces all of this later.
- **Encrypting before the upload:** one more secret that, once lost, makes every backup worthless. The bucket
  encrypts, and personal fields are already sealed with the KMS key.
