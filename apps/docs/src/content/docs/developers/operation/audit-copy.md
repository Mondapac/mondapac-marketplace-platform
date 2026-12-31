---
title: Outside copy of the audit log
description: The copy that shows when somebody rewrote the audit log, how to switch it on, and what its alarm means.
reviewed: 2026-12-31
offByDefault:
  switch: The six AUDIT_ANCHOR_ lines
  where: .env.production on the server, then start the worker again
  before:
    - The project owner approved the price and the seven years
    - The bucket, its two users and its alarm exist in an AWS account that is not the account of the server
    - Every check of docs/security/runbooks/audit-anchor.md is done on a trial bucket first
sources:
  - apps/api/src/platform/audit/audit-anchors.ts
  - apps/api/src/platform/audit/s3-anchor-store.ts
  - scripts/deploy/audit-anchor.template.yaml
  - docs/security/runbooks/audit-anchor.md
---

Every row of the audit log has a seal over the rows before it, so a changed row shows. But whoever owns the whole database can change a row and make all seals new. The outside copy is there for this case.

## How it works

- **The worker puts the newest seal of each Market into a bucket** outside the server: once a day in any case, and within an hour after a change. Such a copy is a position, a time and a hash. It has no content of the audit log.
- **Nobody can change or delete a copy** for seven years, not even the owner of the AWS account.
- **Every hour the check compares** the database with the copies of the last days, and once a day with all of them. A difference is `audit.anchor.mismatch` in the log. Treat it as an incident.
- **An alarm outside the server waits for silence.** Two people get an email when a Market has had no copy for more than 25 hours, or no full check without a finding for more than 28. So it also rings when the worker is off, or when somebody on the server stops the copying or the checking quietly.

The bucket holds a second thing: the **operator log**, one line for each command that somebody ran on the server for a whole Market.

What changed after the last copy, at most about an hour, has no proof from outside.

## Switch it on

The steps, the checks and the price are in `docs/security/runbooks/audit-anchor.md`. The template `scripts/deploy/audit-anchor.template.yaml` makes the bucket, the users and the alarm. At the end six lines go into `.env.production`:

| Line | What it is |
| --- | --- |
| `AUDIT_ANCHOR_BUCKET`, `AUDIT_ANCHOR_REGION` | The bucket and its AWS region |
| `AUDIT_ANCHOR_WRITE_ACCESS_KEY_ID`, `AUDIT_ANCHOR_WRITE_SECRET_ACCESS_KEY` | The key that can only add |
| `AUDIT_ANCHOR_READ_ACCESS_KEY_ID`, `AUDIT_ANCHOR_READ_SECRET_ACCESS_KEY` | The key that can only read |

Give all six or none. Only the worker and the [operator commands](/developers/get-started/first-admin/#on-a-server) take them; the API and the photo worker refuse to start with one of them. So do not put them into the `.env` of your own computer, which all programs share.

After the start the log of the worker has `audit.anchor.store`. Without this line the copy is off.

## In the log

| Word | It means |
| --- | --- |
| `audit.anchor.read` | A comparison read the copies: how many, and in how many milliseconds |
| `audit.anchor.failed` | The bucket cannot be written: once when it starts, then once a day |
| `audit.anchor.unreadable` | The check could not read the bucket to the end. It says so each hour |
| `audit.anchor.retry` | A further try in the same outage |
| `audit.anchor.recovered` | The outage is over |
| `audit.anchor.mismatch` | The database and a copy differ, or something else lies in the bucket |
| `audit.epoch.mismatch` | A new part of the chain was opened here and the copy does not know it, or the other way round. Follow `docs/security/runbooks/audit-recovery.md` |

What to do when the alarm comes is in the runbook, part 6.

## After a restore or a break

A restored database is older than its copy. If the worker started now, it would write other seals under names that are taken. So the worker stays stopped until an operator opened a new part of the chain. That command also says which rows are lost. See [Backup and recovery](/developers/operation/backup/).

## Try it on your computer

`pnpm test:anchor` runs the store against a small S3 server in Docker ([Tests](/developers/quality/tests/)). It needs no AWS account.
