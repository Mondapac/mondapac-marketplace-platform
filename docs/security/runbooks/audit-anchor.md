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

- [ ] The project owner approved the price in writing. Our estimate for one Market: some cents a month in the first years, about
      1 USD a month in year 7. Most of it is the daily reading of all copies, which grows; each start of the worker reads them
      once more. The monitor, the alarm and the emails are inside the free amounts.
- [ ] The project owner approved the **7 years** once more, by name. The bucket is in compliance mode: AWS itself cannot
      shorten it. Only closing the whole AWS account ends it earlier.
- [ ] The server has a fixed address (Elastic IP), and its network has no S3 gateway endpoint: through one, S3 does
      not see that address.
- [ ] The server runs a release with this feature, its `docker-compose.prod.yml` included. An older file does not pass the
      settings on, without a word.
- [ ] Two people get the alarm. Neither may be only somebody who can write to the database (platform-audit.md, Q7).

## 2. The account

1. Make a **new AWS account**, with its own root email and MFA. Nobody who runs the server or the database gets
   access to it. Never use the account of the server.
2. Choose the **paid plan**. An account on the free plan closes by itself after six months, and the copies go with it. Use a
   payment card that will be renewed, and a root mailbox that two people can read.
3. In Billing, make a budget of 5 USD a month with an email at 100%. A stolen write key can delete nothing, but it can
   fill the bucket with objects that stay for 7 years; the budget is what tells you.
4. Make no access key for the root user. Run the commands of section 3 in **CloudShell**, in the console of the new account, in
   the region `ap-southeast-2`.

## 3. The trial stack, then the real one

Do sections 3 to 5 twice. First with the stack name `audit-anchor-trial`, a bucket name that ends with `-trial` and
`RetentionDays=1`. When every check of section 5 is ticked, again with `audit-anchor`, the real bucket name and
`RetentionDays=2557`. Never point a server with real data at the trial bucket.

Upload `scripts/deploy/audit-anchor.template.yaml` to CloudShell. The first command must answer the number of the **new**
account; if not, stop.

```bash
aws sts get-caller-identity --query Account
aws cloudformation deploy --stack-name audit-anchor-trial \
  --template-file audit-anchor.template.yaml --capabilities CAPABILITY_NAMED_IAM \
  --parameter-overrides BucketName=<bucket> RetentionDays=1 Markets=AU \
    ServerAddress=<server ip> FirstEmail=<email> SecondEmail=<email>
```

When it fails: read the events of the stack in the console, delete the stack, correct the value, and run it again.

**The two emails.** AWS sends each person a link to confirm. Do not click it: such a subscription can be ended by anybody who gets
a forwarded alarm. Each person sends you the part after `Token=` in the link, and you run, for each (the topic is `AlarmTopic` in the outputs of
the stack):

```bash
aws sns confirm-subscription --topic-arn <topic> --token <token> --authenticate-on-unsubscribe true
aws sns get-subscription-attributes --subscription-arn <the answer> --query Attributes.ConfirmationWasAuthenticated
```

The second one must say `true`. If not, a mail scanner opened the link first: delete the subscription, and add it again.

Then ring the alarm once by hand. Both people must get both emails:

```bash
aws cloudwatch set-alarm-state --alarm-name <stack>-no-fresh-anchor --state-value OK --state-reason test
aws cloudwatch set-alarm-state --alarm-name <stack>-no-fresh-anchor --state-value ALARM --state-reason test
```

**The two keys.** Make one access key for each user the stack names (`...-write`, `...-read`), in the console under IAM. Put
them straight into the password store.

**To change a value later,** give only that one; the others stay. Never repeat the whole first command:

```bash
aws cloudformation deploy --stack-name audit-anchor --template-file audit-anchor.template.yaml \
  --capabilities CAPABILITY_NAMED_IAM --parameter-overrides ServerAddress=<new ip>
```

**To remove a stack:** delete the access keys of both users, then the stack. The bucket stays, with its policy. The bucket of the
trial can go too, one day after its last copy: delete its policy, empty it, delete it.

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

Start the worker again and look at it. The first line makes the short command `dc`, also used below; name the backup file in it too,
where the backups are on:

```bash
dc() { docker compose --env-file .env.production -f docker-compose.prod.yml "$@"; }
dc up -d --no-build worker
dc ps worker
dc logs --since 5m worker | grep -e audit.anchor -e AUDIT_ANCHOR
```

`audit.anchor.store` in the log: the copy is on. The worker starts again and again, and the log names a line with
`AUDIT_ANCHOR_`: one of the six is wrong or missing. **Take all six out and run `up` again**, because without the worker no
email, no event and no timed job runs. Then look for the fault in peace.

Only the worker gets these keys; the API refuses to start with one of them.

Limit: the API and the worker run on one host. Whoever has root there can read both keys. They can add objects, also false signs
of life for the monitor. They cannot change or delete a copy.

## 5. Checks on the real bucket

The tests use a stand-in, and it cannot prove these. Tick each one on the trial stack, and those marked (real) again on
the real one. Write down the date and who did it. `A` is an administrator of the anchor account, in CloudShell. `W` is the write key
and `R` the read key, used **from the server**: there, run the AWS CLI in a container and type the keys in, so that they are not in
the history of the shell:

```bash
read -rs AWS_ACCESS_KEY_ID; read -rs AWS_SECRET_ACCESS_KEY; export AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY
echo '{}' > /tmp/x.json; openssl rand -out /tmp/k 32
s3api() { docker run --rm -v /tmp/x.json:/x.json -v /tmp/k:/k -e AWS_ACCESS_KEY_ID -e AWS_SECRET_ACCESS_KEY \
  -e AWS_REGION=ap-southeast-2 public.ecr.aws/aws-cli/aws-cli s3api "$@"; }
s3api put-object --bucket <bucket> --key audit-anchors/trial/1 --body /x.json --if-none-match '*'
```

Close this shell at the end.

- [ ] (real) The account is on the paid plan.
- [ ] (real) The object `audit-anchors/<market>/heartbeat/<date>` is there within a minute of the start, and so is one under
      `audit-anchors/<market>/1/`. Within about an hour there is one under `audit-anchors/<market>/verified/`.
- [ ] (real) `A`: `aws s3api get-object-retention` on the first one says `COMPLIANCE` and the right day.
- [ ] `A`: delete the policy of the bucket for a moment, else the policy refuses and proves nothing about the lock. Then
      `aws s3api delete-object --version-id ...` on the heartbeat is refused, with and without
      `--bypass-governance-retention`, and so is `put-object-retention` with an earlier day. Put the policy back (the text of it
      from `aws s3api get-bucket-policy`, saved before) and compare.
- [ ] `W`: the put above succeeds once. The second time it answers 412, and without `--if-none-match` 403.
- [ ] `W`: on the new key `audit-anchors/trial/2`, with `--if-none-match '*'`, each of these is refused (403):
      `--storage-class GLACIER`; `--server-side-encryption aws:kms`; `--sse-customer-algorithm AES256 --sse-customer-key fileb:///k`.
- [ ] `W` cannot get, list or delete. `R` cannot put or delete.
- [ ] `W` and `R` are refused from another address than the server's.
- [ ] (real) The key pair of the server's own role or files is refused on this bucket.
- [ ] (real) `dc exec worker node dist/audit-verify.js --market AU --full` ends with `0`. Its answer has
      `"outsideCopy":"read"`, `anchorsRead` above 0, and `newestAnchor` at or just below `pinnedHead`.
- [ ] (real) The email "OK" of the alarm came, to both people, within about 2 hours of the start of the worker.
- [ ] Disable the rule of the monitor (EventBridge). The alarm comes within about 2 hours: a monitor that stopped is
      an alarm too. Enable it again. Note the time it took.
- [ ] Stop the worker when it has run over one midnight UTC. The alarm comes about an hour after the heartbeat is 25 hours old,
      so at about 02:00 UTC the next day. Start it again: "OK" comes.
- [ ] Hold the lock of the **sealer**, as a taken-over API could, from before one midnight UTC. In one session of
      `dc exec postgres psql -U postgres mondapac`: `BEGIN; SELECT pg_advisory_xact_lock(-1898058480644453056);` and leave it open. The log of the worker has
      `job.starved` after 15 minutes, and the alarm comes as above.
- [ ] The same with the lock of the **verifier**, `-4695542868400013594`: `job.starved` after about 3 hours, and the alarm about
      an hour after the last `verified` object is 28 hours old.

- [ ] **Last of all**, measure on the trial. These objects are not the sealer's, so from then on every check has findings and the
      alarm rings and stays on: the trial is over after it.

      ```bash
      for n in $(seq -w 1 1000); do s3api put-object --bucket <trial bucket> --key audit-anchors/AU/1/900000000000000$n \
        --body /x.json --if-none-match '*' > /dev/null; done
      ```

      Then run `audit-verify --full` as above; it ends with `2`. In its output, `audit.anchor.read` has `versions` and `ms`. More
      than 360 versions a second is enough to read 7 years of one Market (about 64 000) in one run of 3 minutes. With less, a full
      check takes more runs, one each hour. Below 180, ask Kazem before the real start: the alarm allows for about 3 runs. Note
      the number here.

The two long numbers are the locks of the jobs `platform.audit-seal` and `platform.audit-verify` (`jobLockKey` in the code).

## 6. When the alarm comes

A Market had no heartbeat for more than 25 hours, or no full check without a finding for more than 28, or the monitor stopped. Until you know better, treat it as an
attack: stopping the copy is the first thing somebody does who wants to rewrite the log.

1. In the anchor account, read the log of the monitor. `audit-anchor.late AU:heartbeat` names the Market
   and what is missing: `heartbeat` is the sealer's, `verified` the verifier's. An error, or no line at
   all: the monitor itself is broken; look at the function and its rule.
2. On the server, is the worker running? `worker.heartbeat` comes each minute.
3. In its log, look for these words:

   | Word | It means |
   | --- | --- |
   | `audit.anchor.failed` with a `reason` | The bucket did not answer. `AccessDenied`: the key, the address of the server or the policy. `TimeoutError`: the network |
   | `audit.anchor.unreadable` with a `reason` | The check could not read the copies to the end; the reasons are the same, or `NoAnchors`: the bucket holds none |
   | `audit.anchor.mismatch` | Another object is where the copy belongs. An attack until proven otherwise |
   | `audit.chain.broken`, `audit.seal.watermark-future` | The sealer stopped on purpose, because the chain is damaged |
   | `audit.seal.failed`, `audit.seal.stalled` | The sealer runs but cannot write |
   | `audit.seal.catching-up`, a warning | Rows waited while no worker ran, and are being sealed. Once after a start is normal. At every start again: the worker dies in its first run, and that is an incident |
   | `audit.verify.incomplete` | The check did not get to its end, so there is no `verified` |
   | Any other `audit.` with `"alert":true` | The check found something. Section 7, and [incident-response.md](../incident-response.md) |
   | `job.starved` with `platform.audit-seal` or `platform.audit-verify` | Somebody else holds the lock of this job: step 4 |

4. Nothing of this? Or `job.starved`? Then somebody else may hold the lock of one of the two jobs: each of its runs is skipped. Look, as the
   superuser of the database, a few times:

   ```sql
   SELECT l.classid, a.usename, a.client_addr, a.pid, a.xact_start, a.query
     FROM pg_locks l JOIN pg_stat_activity a USING (pid)
    WHERE l.locktype = 'advisory' AND l.granted
      AND (l.classid, l.objid) IN ((3853041118, 1111821632),   -- the sealer
                                   (3201701027, 2774925030));  -- the verifier
   ```

   The worker (`mondapac_worker_login`) holds the first for seconds, at most one minute, and the second for at most 10 minutes. Any other login that holds it,
   above all `mondapac_api`, or the worker for longer, is a break-in: save this answer, then follow
   [incident-response.md](../incident-response.md) as S1. Only then end the session with `pg_terminate_backend(<pid>)`.
5. When it is solved, run `audit-verify --full` as in section 5, then start the worker again: its first check is a full one and gives
   the sign the alarm waits for. The gap stays a gap: changes made in it before the next copy
   have no proof from outside. Write the first and last time of it into the incident log.

`audit.anchor.failed` of the sealer comes once when an outage starts and once a day while it lasts, not each minute. In between the log has
`audit.anchor.retry`, and at the end `audit.anchor.recovered`. With `"anchor":"verified"` it is the check's, which could not tell the monitor that all is well, and tries again each hour. A check that could not read the copy says `audit.anchor.unreadable`, each hour.

## 7. A finding against the copy

`audit.anchor.mismatch` says that the database and the copy differ, or that an object is not the sealer's. Change nothing, on
either side. S1, [incident-response.md](../incident-response.md). With `A`, list all versions under the Market and compare
the position in the finding with the object: the copy is the one to believe if it was written on its own date.

Many findings at once, with `"missing":"TooManyRecentAnchors"` or `"ReadingContinues"` in `audit.anchor.read`: somebody floods
the bucket with the write key. Replace the key (section 8). The real copies stay, and every check still compares them: first
the last days, then a part of the rest, and the next full one goes on there. But the planted objects stay for 7 years, so the
checks keep naming them. So no `verified` is
written, and the alarm stays on and hides every later fault. Read the log of the monitor each day, and move to a new bucket soon
(section 8).

## 8. A leaked or old key

Make a second key for the user, put it on the server, start the worker again, see that `audit.anchor.failed` does not come,
then delete the first key. A leaked **write** key can add objects, never change one. A leaked **read** key shows positions and
hashes, no content of the audit log. Both work only from the address of the server.

One kind of planted object does lasting harm: a heartbeat for a day that is still to come. That name is then taken, so
the real heartbeat of that day is refused (`audit.anchor.mismatch`) and the alarm rings on that day. After a write key was
abused, list `heartbeat/` and `verified/` of the Market with `A`. If there are dates after today, or the flood of section 7 is in the
way, make a **new bucket**: the same template with a new stack name and bucket name, new keys, the checks marked (real), then the six
lines on the server. The worker puts a copy there at its start. Keep the old bucket: it is the only proof for the time
before. Run `audit-verify --full` against it once more, with the old settings, just before the change. When the new
alarm said "OK", delete the two old keys and the old stack; its bucket stays.

When the address of the server changes, update the stack with the new `ServerAddress` before the move (section 3).

## 9. Later

- Never move these objects to an archive class; the policy of the bucket refuses such a rule. The daily check reads them all.
- After a new bucket (section 8), once an epoch was ever opened: put the start of every epoch into it with
  `audit-chain-copy-epoch`, one command for each ([audit-recovery.md](audit-recovery.md) 4), before the next full check. The correlation ids are
  in the operator log of the old bucket.
- After a restore of the database, the copy is ahead of the chain. The worker stays stopped until the new epoch is open:
  [audit-recovery.md](audit-recovery.md). The same after a broken chain.
- The bucket also holds the operator log, under `audit-anchors/operator-log/`: [operator-commands.md](operator-commands.md).
- Look at the subscribers of the topic once every three months: two, both confirmed.
- A **second Market** needs an alarm of its own first: there is one for all, and while it rings for one Market, a second one is not told
  (FE-20261231-audit-anchor-alarm-per-market). Then update the stack with the new `Markets` on the day its first change is sealed.
- Switching it off, by taking the six lines away, is a decision of the project owner and Ali: the alarm then rings, and ADR-0032
  forbids it once there is real data.
