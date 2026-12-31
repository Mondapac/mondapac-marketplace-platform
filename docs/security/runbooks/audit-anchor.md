# Runbook: the copy of the audit log outside the server

Part of [incident-response.md](../incident-response.md). Owner of the AWS steps: Kazem (devops-engineer).
Reviewer: Hassan (security-tester). Design: [platform-audit.md](../../design/domain/platform-audit.md) 8,
ADR-0032 decision 2. Template: `scripts/deploy/audit-anchor.template.yaml`.

Whoever owns the database can rewrite the audit log and every seal in it. This copy is what shows it: at least once a
day, and hourly while things change, the worker puts the newest seal of each Market into a bucket that nobody can
change, in an AWS account that the people of the server do not run. An hourly check compares the two. It is off
until the six `AUDIT_ANCHOR_` lines are set.

Due before the real start (version 1), and for every other environment ADR-0032 names. Not for the online demo.

## 1. Before anything is made

- [ ] The project owner approved the price in writing. Our estimate: under 1 USD a month. Most of it is the daily
      reading of all copies, which grows over 7 years; the monitor, the alarm and the emails are inside the free amounts.
- [ ] The project owner approved the **7 years** once more, by name. The bucket is in compliance mode: AWS itself cannot
      shorten it. Only closing the whole AWS account ends it earlier.
- [ ] The server has a fixed address (Elastic IP), and its network has no S3 gateway endpoint: through one, S3 does
      not see that address.
- [ ] Two people get the alarm. Neither may be only somebody who can write to the database (platform-audit.md, Q7).

## 2. The account

1. Make a **new AWS account**, with its own root email and MFA. Nobody who runs the server or the database gets
   access to it. Never use the account of the server.
2. In Billing, make a budget of 5 USD a month with an email at 100%. A stolen write key can delete nothing, but it can
   fill the bucket with objects that stay for 7 years; the budget is what tells you.
3. Region `ap-southeast-2`.

## 3. The trial stack, then the real one

Do sections 3 to 5 twice. First with the stack name `audit-anchor-trial`, a bucket name that ends with `-trial` and
`RetentionDays=1`. When every check of section 5 is ticked, again with `audit-anchor`, the real bucket name and
`RetentionDays=2557`. Never point a server with real data at the trial bucket.

```bash
aws cloudformation deploy --region ap-southeast-2 --stack-name audit-anchor-trial \
  --template-file scripts/deploy/audit-anchor.template.yaml --capabilities CAPABILITY_NAMED_IAM \
  --parameter-overrides BucketName=<bucket> RetentionDays=1 Markets=AU \
    ServerAddress=<server ip> FirstEmail=<email> SecondEmail=<email>
```

Both people confirm the email that AWS sends. The first alarm email comes within about an hour, because there is no copy
yet. That is right.

Then make one access key for each of the two users the stack names (`...-write`, `...-read`), in the console
under IAM. Put them straight into the password store.

The stack leaves the bucket and its policy in place when it is deleted. The trial bucket can be emptied after its one day:
delete the bucket policy first.

## 4. On the server

In `.env.production` (all six lines or none):

```
AUDIT_ANCHOR_BUCKET=<bucket>
AUDIT_ANCHOR_REGION=ap-southeast-2
AUDIT_ANCHOR_WRITE_ACCESS_KEY_ID=
AUDIT_ANCHOR_WRITE_SECRET_ACCESS_KEY=
AUDIT_ANCHOR_READ_ACCESS_KEY_ID=
AUDIT_ANCHOR_READ_SECRET_ACCESS_KEY=
```

Start the worker again: `docker compose --env-file .env.production -f docker-compose.prod.yml up -d --no-build worker`.
Its log says `audit.anchor.store`; without that line the copy is off. Only the worker gets these keys; the API refuses to start with
one of them.

Limit: the API and the worker run on one host. Whoever has root there can read both keys. They can add objects and stop
the copying, which the monitor shows. They cannot change or delete a copy.

## 5. Checks on the real bucket

The tests use a stand-in, and it cannot prove these. Tick each one on the trial stack, and those marked (real) again on
the real one. Write down the date and who did it. `W` is the write key and `R` the read key, used **from the server**;
`A` is an administrator of the anchor account.

- [ ] (real) The object `audit-anchors/<market>/heartbeat/<date>` is there within a minute of the start, and after the next change
      in the panel (plus 5 minutes) one under `audit-anchors/<market>/1/`.
- [ ] (real) `A`: `aws s3api get-object-retention` on it says `COMPLIANCE` and the right day.
- [ ] `A`: deleting that version is refused, also with `--bypass-governance-retention`.
- [ ] `W`: `aws s3api put-object` on the same key is refused without `--if-none-match '*'` (403) and with it (412).
- [ ] `W`: on a new key under `audit-anchors/trial/`, with `--if-none-match '*'`, a put with
      `--storage-class GLACIER`, with `--server-side-encryption aws:kms`, and with `--sse-customer-algorithm AES256` and a key is
      refused each time (403). The same put with none of them succeeds.
- [ ] `W` cannot get, list or delete. `R` cannot put or delete.
- [ ] `W` and `R` are refused from another address than the server's.
- [ ] (real) The key pair of the server's own role or files is refused on this bucket.
- [ ] (real) `docker compose ... exec worker node dist/audit-verify.js --market AU --full` answers `"outsideCopy":"read"`
      and ends with `0`.
- [ ] (real) Measure: the line `audit.anchor.read` with `"scope":"all"` in the log of the worker has `versions` and `ms`. The reading
      must end within 180 000 ms after 7 years, about 64 000 copies of one Market: with some thousands of objects under a
      Market code that is not used, more than 360 versions a second is enough. Note the number here.
- [ ] (real) The email "OK" of the alarm came.
- [ ] Stop the worker over one midnight UTC. The alarm comes between 01:00 and about 02:15 UTC. Start it again: "OK" comes.
- [ ] Disable the rule of the monitor (EventBridge). The alarm comes within about an hour: a monitor that stopped is
      an alarm too. Enable it again.
- [ ] Hold the job lock of the sealer, as a taken-over API could, over one midnight UTC. The alarm comes, although the server
      logs no error. In one session of `psql`, as the superuser: `BEGIN; SELECT pg_advisory_xact_lock(-1898058480644453056);`
      and leave it open. This number is the lock of the job `platform.audit-seal` (`jobLockKey` in the code).

## 6. When the alarm comes

A Market had no heartbeat for more than 25 hours, or the monitor stopped. Until you know better, treat it as an
attack: stopping the copy is the first thing somebody does who wants to rewrite the log.

1. In the anchor account, read the log of the monitor. `audit-anchor.late AU` names the Market. An error, or no line at
   all: the monitor itself is broken; look at the function and its rule.
2. On the server, is the worker running? `worker.heartbeat` comes each minute.
3. In its log, look for these words:

   | Word | It means |
   | --- | --- |
   | `audit.anchor.failed` with a `reason` | The bucket did not answer. `AccessDenied`: the key, the address of the server or the policy. `TimeoutError`: the network |
   | `audit.anchor.mismatch` | Another object is where the copy belongs. An attack until proven otherwise |
   | `audit.chain.broken`, `audit.seal.watermark-future` | The sealer stopped on purpose, because the chain is damaged |
   | `audit.seal.failed`, `audit.seal.stalled` | The sealer runs but cannot write |

4. Nothing of this? Then somebody else may hold the lock of the sealer: each run is skipped, without an error. Look, as the
   superuser of the database, a few times:

   ```sql
   SELECT a.usename, a.client_addr, a.pid, a.xact_start, a.query
     FROM pg_locks l JOIN pg_stat_activity a USING (pid)
    WHERE l.locktype = 'advisory' AND l.granted
      AND l.classid = 3853041118 AND l.objid = 1111821632;
   ```

   The worker (`mondapac_worker_login`) holds this lock for seconds, at most one minute. Any other login that holds it,
   above all `mondapac_api`, or the worker for longer, is a break-in: save this answer, then follow
   [incident-response.md](../incident-response.md) as S1. Only then end the session with `pg_terminate_backend(<pid>)`.
5. When it is solved, run `audit-verify --full` as in section 5. The gap stays a gap: changes made in it before the next copy
   have no proof from outside. Write the first and last time of it into the incident log.

`audit.anchor.failed` comes once when an outage starts and once a day while it lasts, not each minute. In between the log has
`audit.anchor.retry`, and at the end `audit.anchor.recovered`.

## 7. A finding against the copy

`audit.anchor.mismatch` says that the database and the copy differ, or that an object is not the sealer's. Change nothing, on
either side. S1, [incident-response.md](../incident-response.md). With `A`, list all versions under the Market and compare
the position in the finding with the object: the copy is the one to believe if it was written on its own date.

Many findings at once, with `"missing":"TooManyRecentAnchors"` or `"ReadingContinues"` in `audit.anchor.read`: somebody floods
the bucket with the write key. Replace the key (section 8). The real copies stay, and every check still compares them: first
the last days, then a part of the rest, and the next full one goes on there. But the planted objects stay for 7 years, so the
checks keep naming them. When they are in the way, move to a new bucket (section 8).

## 8. A leaked or old key

Make a second key for the user, put it on the server, start the worker again, see that `audit.anchor.failed` does not come,
then delete the first key. A leaked **write** key can add objects, never change one. A leaked **read** key shows positions and
hashes, no content of the audit log. Both work only from the address of the server.

One kind of planted object does lasting harm: a heartbeat for a day that is still to come. That name is then taken, so
the real heartbeat of that day is refused (`audit.anchor.mismatch`) and the alarm rings on that day. After a write key was
abused, list `audit-anchors/<market>/heartbeat/` with `A`. If there are dates after today, or the flood of section 7 is in the
way, make a **new bucket**: the same template with a new stack name and bucket name, new keys, the checks marked (real), then the six
lines on the server. The worker puts a copy there at its start. Keep the old bucket: it is the only proof for the time
before. Run `audit-verify --full` against it once more, with the old settings, just before the change.

When the address of the server changes, update the stack with the new `ServerAddress` before the move.

## 9. Later

- Never move these objects to an archive class; the policy of the bucket refuses such a rule. The daily check reads them all.
- After a restore of the database, the copy is ahead of the chain. The worker stays stopped until the new epoch is open
  (platform-audit.md 9.1; the command is part of audit log PR 3.3).
- A new Market: update the stack with the new `Markets` on the day its first change is sealed.
- Switching it off, by taking the six lines away, is a decision of the project owner and Ali: the alarm then rings, and ADR-0032
  forbids it once there is real data.
