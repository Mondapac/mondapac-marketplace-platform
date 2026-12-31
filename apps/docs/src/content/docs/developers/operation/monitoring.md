---
title: Monitoring and logs
description: How to see that the platform is well, and how to find one request in the log.
reviewed: 2026-12-31
sources:
  - apps/api/src/platform/health/health.controller.ts
  - apps/api/src/platform/logging/**
  - apps/api/src/platform/worker/worker-runtime.ts
  - apps/api/src/audit-verify.ts
---

Three things tell you how the platform is: two endpoints, the log, and the alerts in the admin panel.

## Is it alive?

| Question | Ask | Good answer |
| --- | --- | --- |
| Does the API run? | `GET /health` | `200` |
| Can it work? | `GET /health/ready` | `200`. `503` means no database |
| Does the worker run? | Its log | `worker.heartbeat` each minute |
| Does the photo worker run? | Its log | `photo-worker.heartbeat` |

Let the load balancer ask `/health/ready`. The worker opens no port, so watch its heartbeat instead: an alarm after five minutes of silence is a good start.

## The log

Every line is one JSON object on the standard output. `LOG_LEVEL` says how much is written. A line has a `msg`, which is a fixed word such as `job.failed`, so you can count and search it.

The log never has a password, a key, a cookie, the body of a request, or the search words after the `?` of a web address. If you add a line, keep it that way: an id is enough.

## Find one request

Every answer has the header `x-correlation-id`. All lines of this request have the same value.

Example: a seller reports an error at 10:42.

1. Open the page again with the network view of the browser, and copy `x-correlation-id` from the red request. If this is not possible, search by time and path.
2. Search the log:

   ```bash
   docker compose --env-file .env.production -f docker-compose.prod.yml logs api | grep 4b1c9f0e
   ```

3. Read from the first line down. The first error is the cause.
4. If the request was fine but nothing happened afterwards, look at the log of the worker: the event may have failed.

## Words worth an alarm

| In the log | It means |
| --- | --- |
| `job.failed` | A timed job ended with an error. It runs again by itself; often is bad |
| `job.starved` | A timed job was skipped many times in a row, because another process holds its lock. With one worker this must not happen. For a job of the audit log treat it as an incident |
| `outbox.lagging` | Events wait too long. The worker is slow or away |
| `event-delivery.dead` | An event was given up after many tries. Somebody must look |
| `rate-limit.store-degraded` | Redis is away. The API goes on with its own counting |
| `connections.not-opened` | A saved key cannot be read |
| `audit.…` with `"alert": true` | The check of the audit log found something, such as a changed or missing row. Treat it as an incident |
| `audit.seal.catching-up` | A warning: records of the audit log waited while no worker ran, and are being sealed. Once after a start is normal. When it comes back at every start, the worker dies in its first run: treat it as an incident |
| `audit.finding.not-recorded` | The check of the audit log found something and could not write it into the database. The line `audit.…` before it says what |

`audit.anchor.failed` and `audit.anchor.unreadable` say nothing about the log itself: the copy outside the server could not be written, or not read to the end. They do not come each minute: once per outage for writing, once an hour for the check.

## The alerts in the panel

**Security › Alerts** shows what needs a person: unusual changes, failed checks of the books, and signs of misuse. **Security › On call** says who is responsible this week. Money has a page of its own, **Accounting › Money checks**.

Some alerts also go by email. That works only when emails are sent.

## Check the audit log

Every important change leaves a row with a seal over the rows before it, so the check finds a row that was changed later. The worker makes this check by itself: every hour for the new rows, and once a day for all of them. What it finds opens an alert in the panel, and its error lines stay in the logs. The result in the database is only a report, because somebody who can change the log can change the report too.

To check all rows of a Market yourself, from the repository on your computer:

```bash
APP_ROLE=api node apps/api/dist/audit-verify.js --market AU --full
```

On a server the program is inside the container:

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml \
  exec api node dist/audit-verify.js --market AU --full
```

When the [outside copy](/developers/operation/audit-copy/) is switched on, write `exec worker` in place of `exec api`, or `run --rm operator` while the worker is stopped. Only these two can compare the rows with that copy. `outsideCopy` in the answer says whether it did: `read` is good (`recent` without `--full`), `incomplete` means that a part could not be read, `not-set-up` that there is no copy or that you asked the wrong container.

`0` means that everything is in order, `2` that something was found, `3` that the check did not finish (it ran out of time, or a part of it could not be read). `1` means that the command itself was wrong. It only reads.

### When the chain is broken

Then the worker stops sealing on purpose, and nobody repairs anything. An operator opens a new part of the chain, an **epoch**. It goes on from the last good seal that the outside copy also knows, and the broken part stays as evidence. The command needs the outside copy. The steps are in `docs/security/runbooks/audit-recovery.md`. In the answer of the check, `epoch` is the part in use, and `closedEpochs` lists the older ones, each with the number of seals that no longer count.

## If something goes wrong

| You see | Look at |
| --- | --- |
| `ready` answers `503` | Is PostgreSQL running, and can the server reach it? |
| Everything is slow | The slowest queries of PostgreSQL, then the number of connections |
| The numbers on a page are old | The worker. It builds them |
| The log is empty | `LOG_LEVEL` is too high, or you look at another role |
