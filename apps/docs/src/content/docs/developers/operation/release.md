---
title: Release steps
description: Bring a new version onto a server without a break, and go back when you must.
reviewed: 2026-12-30
sources:
  - docker-compose.prod.yml
  - scripts/check-migrations-reversible.mjs
  - docs/process/speed-mode.md
---

A release brings what is on `main` to a server. The most important rule is the order: **tables first, then API and worker, then the panels and the site.** The old program works with new tables, but a new page cannot work with an old API.

The commands are for the setup on [Production stack](/developers/operation/production-stack/).

## The day before

1. `main` is green in [CI](/developers/quality/ci/).
2. Read "Before the release" in each pull request that is new since the last time. Write one list in the right order: migrations, settings, switches.
3. Look for new variables in `.env.example` and prepare their values.
4. Choose a quiet hour, not the busiest one of the shops.
5. Tell the team who does it and who watches.

## The release

1. **Note the version that runs now.** You need it to go back.
2. **Make a backup** of the database, and check that the file is not empty. See [Backup and recovery](/developers/operation/backup/).
3. **Get the new code** and build the images. The old ones still run.
4. **Migrate.** Read the output to the end. If a migration fails, stop here. The old program goes on.
5. **Start the API and the worker.** Wait until `/health/ready` answers and the log says `worker.started`. Never leave an old worker beside a new one for long.
6. **Start the panels and the site.**
7. **Look.** Open the home page, a product and the cart. Sign in to both panels. Open an order. Watch the log for a quarter of an hour.
8. **Set the switches** from your list, one after the other. A new feature is off until somebody turns it on.

The worker stops politely: it finishes what it has begun, for up to ten seconds. What is not finished is done again later.

## Go back

First ask whether you can turn the feature off instead. A switch is faster and safer than an old version.

1. Start the old version of the panels and the site, then of the API and the worker.
2. **Leave the tables as they are.** They were made so that the old program can use them.
3. Take a migration back only when it is the cause, and only the newest one first. Its `down.sql` can delete a column with everything in it. Two people decide this, and a backup comes first.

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
| A migration waits and does nothing | A long query holds the table. Find it before you stop anything |
| A migration failed half way | Do not start it again. Read what it did, correct it, and ask the database designer |
| `/health/ready` answers `503` | The API does not reach the database |
| Many errors only in the panel | It is newer than the API. Start the API of the same version |
