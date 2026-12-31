---
title: Backups
description: See whether the automatic backups of the database work, and read the log of every backup, restore test and restore.
reviewed: 2026-12-31
sidebar:
  order: 3
covers:
  - admin:/security/backups
offByDefault:
  switch: Automatic backups
  where: docker-compose.backup.yml, named in every docker compose command of the server
  before:
    - The steps of Backup and recovery, for developers, are done on the server
sources:
  - apps/admin/messages/en.json#backups
  - apps/admin/src/backups/**
  - apps/api/src/modules/security/domain/backup-run.ts
  - scripts/backup/plan.mjs
---

A backup is a copy of the whole database, kept outside the server. It is made by itself each night. This page says if that works, and lists what was done.

- <i class="i-lock"></i> **Where:** in the menu of the admin panel, open **Audit Logs**, then **Backups**.
- <i class="i-users"></i> **Who can use it:** the role needs `security.backups.view`. To save a filter for everybody, it needs `security.backups-saved-filter.share`.

This page only shows. A backup, a test or a restore is started on the server, by somebody with access to it: see [Backup and recovery](/developers/operation/backup/).

## How the backups stand

The upper part renews itself every 30 seconds.

| It says | What it means | What to do |
| --- | --- | --- |
| **Automatic backups are off** | This server has never reported a backup | Fine on a server for trying things. Not fine on the real one: tell the technical team |
| **All is well** | The last backup, the last test and the changes since then are in order | Nothing |
| **Needs attention** | Something is wrong, and the page says what | Tell the technical team today |
| **No report** | The backups have said nothing for more than 16 minutes | Tell the technical team at once. Nobody knows if backups are made |

Below it stand the last successful backup, the last successful restore test, what runs now, and when the server last reported.

When the page cannot read the state, it says **Not known** instead of an old answer.

The page is not the alarm. When something is wrong, or the whole server is away, an email goes out from outside the server.

## The log

There is one row for each run that finished, the newest first.

| Run | What it is | When |
| --- | --- | --- |
| **Full backup** | A copy of the whole database | Each night, and when a person asks for it |
| **Restore test** | The newest backup is brought back beside the live database, read completely, and deleted again | Each month, and when a person asks for it |
| **Restore** | This database itself was brought back from a backup | Only after a loss or a mistake |

- **Result** is **Done** or **Failed**. Under **Failed** you read in which step it stopped. The exact reason is in the log on the server.
- **Data up to** is the newest change a restored database holds. It is known after a restore test or a restore; a full backup shows a dash. After a restore, everything later than this is missing.
- **Started by** is the schedule or a person.

Use the views, the filters and the columns as in every list, and **Export** for a file.

The list is a part of the database. After a restore it ends where the backup ended, and then the row **Restore** follows.

## In the audit log

A backup that a person asked for, a test that passed, every failure and every restore are also written to the audit log. A normal backup of the night is not, so that the important rows stay easy to find.

## Example

On Monday morning Sara opens the page. It says **Needs attention**: the last successful backup is more than 30 hours old. In the log, the run of Sunday has **Failed**, while copying the database. She tells Tom, who looks at the server: its disk is full. He makes space and asks for a backup. A minute later the page says **All is well**, and the new row says that a person started it.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "The last restore test failed." | The newest backup could not be brought back and read | Tell the technical team at once. The test is tried again each hour |
| "The state of the backups can’t be loaded right now." | The server did not answer | Try again in a minute |
| "New changes in the database are not being backed up", or **No report** | Often the server was started without the backups, for example with a command that names only one of the two files | Tell the technical team at once |
| The page says that backups are off, but they were on | This is another, probably new and empty, database | Tell the technical team at once, before anybody works in it |
