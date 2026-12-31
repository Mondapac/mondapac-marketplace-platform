# Runbook: a broken audit chain, and a new epoch

Part of [incident-response.md](../incident-response.md). Owner: Kazem (devops-engineer). Reviewer: Hassan
(security-tester). Design: `docs/design/domain/platform-audit.md` 9.1. Two people, always: one acts, one reads
and writes down.

The seals of the audit log form a chain. When a link is broken, the worker stops sealing on purpose. Nothing is ever
repaired. An operator opens a new **epoch**: a new chain that goes on from the last seal that is intact **and** that the copy
outside the server knows. The broken part stays as evidence. Rows above that seal are sealed again in the new epoch.

`dc` and how to run an operator command: [operator-commands.md](operator-commands.md).

## 1. When

| You have | Reason code |
|---|---|
| `audit.chain.broken`, `audit.chain.gap`, or `audit.anchor.mismatch` on a chain that somebody rewrote | `broken-link` |
| A seal or checkpoint that the worker did not write: `audit.checkpoint.conflict`, `audit.seal.out-of-range`, `audit.seal.stalled` with a foreign seal | `foreign-seal` |
| `audit.seal.watermark-future` | `watermark-future` |
| The outside copy is ahead of the database and **nobody restored a backup**: the end was cut off | `rows-lost` |
| The database was restored from a backup | `restore` |
| We broke it ourselves, by hand | `operator-error` |

All but the last two are a break-in until the opposite is shown: S1, [incident-response.md](../incident-response.md) first.
An epoch does not remove the cause. While somebody else still has access, they can break the next one too.

**Only rows were changed, deleted or added (`audit.row.*`, `audit.seal.time-mismatch`): no epoch.** Sealing goes on, and the
finding must stay. At a position that was copied outside, a changed row also gives `audit.anchor.mismatch` and
`audit.checkpoint.mismatch`; the command knows this and refuses with `only-rows-changed`. `operator-error` opens one all the same, so
use it for a change that you did not make yourself only in the case that section 5 names.

A changed row stays changed. The new epoch seals what the rows above the last good seal say **now**, right or wrong, and then
the check is clean. So these rows are **unproven**: section 2 compares them with a backup first.

Without the outside copy the command refuses (`no-outside-copy`): nothing shows which seal is genuine. Then a break
stays open until the copy is set up, and after a restore no epoch is needed.

## 2. After a break

1. Stop the worker **and the API**: `dc stop worker api`. The site is away until step 6. A row that somebody adds with an old
   date during the recovery would get a normal seal. The alarm outside rings after a day; that is right.
2. Save the evidence before you change anything. Write down each row and position it names:

   ```bash
   (umask 077; dc run --rm operator node dist/audit-verify.js --market AU --full > audit-before.json 2> audit-before.log)
   ```

   Look at the **last line** of the first file: `outsideCopy` must be `read`. With `incomplete` run it again, whatever the exit
   code says; `2` is expected. Copy both files, a fresh backup and the logs of
   the worker into the incident folder.
3. Find and close the way in. Replace the passwords of the database logins when one was used
   ([leaked-secret.md](leaked-secret.md)). Whoever had the worker had the write key of the bucket too: list what lies there with a date
   in the time of the break-in, then replace both keys ([audit-anchor.md](audit-anchor.md) 8), but
   **do not start the worker** as that section says: it stays stopped until step 6. A new bucket, if you need one, comes after
   section 4: an empty one vouches for nothing, and the command would refuse.
4. Open the epoch:

   ```bash
   dc run --rm operator node dist/operator.js audit-chain-new-epoch --market AU --reason <code> --operator <your name>
   ```

   It makes a full check of its own first, so it takes as long as step 2. Keep the answer in the incident log.
   `continuesFrom` is the last good seal, `closedHead` the last seal there was, `disputedFrom` the first position at which
   the outside copy disagreed.
5. **Compare every row above `continuesFrom`** with a backup from before the break, restored beside the live database (the
   page "Backup and recovery"). These rows have the seals of the closed epoch above that position:

   ```sql
   SELECT s.chain_seq, a.* FROM platform.audit_log a JOIN platform.audit_log_seal s
     ON (s.market_id, s.audit_occurred_at, s.audit_log_id) = (a.market_id, a.occurred_at, a.id)
    WHERE s.market_id = 'AU' AND s.epoch = <epoch> AND s.chain_seq > <chainSeq of continuesFrom> ORDER BY s.chain_seq;
   ```

   Also look for rows of that time without any seal. Write each difference into the incident log: after this, nothing in the
   platform names it again.
6. The answer of step 4 said `opened-not-copied`? Section 4, step 1 first. Then start the worker **alone**, before the API:

   ```bash
   dc up -d --no-build --no-deps worker
   dc run --rm operator node dist/audit-verify.js --market AU
   ```

   Repeat the second command every two minutes until `pinnedHead` is a number and the same twice, and the log of the worker has no new
   `audit.seal.lagging`: every row now has its seal, and a row with an old date that comes later is found. Only then
   `dc up -d --no-build api`, and go on with section 4, step 3.

## 3. After a restore

The page "Backup and recovery" of the documentation has the whole restore. This is the part for the audit log; the **worker
stays stopped** until its end. A worker that starts before writes seals at positions the outside copy already knows, and
from then on every check finds a mismatch.

1. **Database roles first.** Run `scripts/db/bootstrap-staging.sh`, then `migrate` (release page, steps 4 and 5). A backup
   may be older than the roles or than the table of epochs.
2. Find the newest chain head that the backups knew: the last line `backup.audit` in the log group `mondapac-backup`, from
   before the loss. It has `epoch`, `chainSeq` and `chainHash` for each Market. After a break-in take one from before it.
3. Open the epoch, for each Market:

   ```bash
   dc run --rm operator node dist/operator.js audit-chain-new-epoch --market AU --reason restore \
     --backup-head <epoch>:<chainSeq>:<chainHash> --operator <your name>
   ```

4. Read `lost` in the answer: for each epoch, the positions that existed once and are gone here. Each is one row of the
   audit log. Their content is not in the outside copy. With the old database still at hand (step 7 of the documentation
   page) read them there, joined on `platform.audit_log_seal`, and save them as a file in the incident folder. Never insert
   them again. Without it, write the numbers and the times of the anchors around them into the incident log.
5. Go on with section 4.

## 4. The end, in both cases

1. The answer says `"outcome":"opened"`. With `opened-not-copied` (exit 2) the epoch is there but its start is not in the
   outside copy: solve what `reason` names, then

   ```bash
   dc run --rm operator node dist/operator.js audit-chain-copy-epoch --market AU --epoch <n> \
     --correlation <correlation id> --operator <your name>
   ```

   Take the correlation id from the **operator log**, of the line of your own command, never from the database: this
   command vouches for the row, so it must be the row you opened. Until it is copied, each check says `audit.epoch.mismatch`.
2. Start the worker: `dc up -d --no-build worker`. The log has seals within a minute. **After a restore: not here.** Go back to the
   page "Backup and recovery"; its last checks of money come first, and it starts the worker.
3. `dc exec worker node dist/audit-verify.js --market AU --full` ends with `0`. `epoch` is the new one and `closedEpochs`
   lists the old one with `closedHead`, `disputedFrom` and the number of its rejected seals. Those are known: each full check
   logs them as `audit.seal.rejected-row`, as information. Is it not `0`? A changed row **below** the last good seal stays a finding for ever;
   that is meant so. Compare with the list of section 2.
4. The alarm outside says "OK" after the first clean full check **of the worker**, not of this command: within a day, or sooner
   when an admin asks for a check. If a finding stays, it cannot: decide with Hassan how the
   alarm is watched from now on.
5. Clear the alert in the admin panel with the number of the incident. The opening itself raises one too, and the
   activity log has "Opened a new chain of the audit log". Tell the project owner.

## 5. When it refuses

| `outcome` | Meaning | Do |
|---|---|---|
| `no-outside-copy` | The copy is not set up | Section 1 |
| `check-incomplete` | The check or the reading of the copy did not end | Look at `audit.anchor.read` in the output, try again; [audit-anchor.md](audit-anchor.md) 6 |
| `epoch-not-copied` | The newest epoch here is not the one in the copy | Did you open it, and only the copying failed? `audit-chain-copy-epoch`. Nobody opened it? A **forged row**: S1, section 6 |
| `outside-is-ahead` | The copy knows newer seals than this database | Was it restored? `restore`. If not, rows were cut off: `rows-lost`, and S1 |
| `nothing-found` | The check is clean, there is nothing to recover from | Nothing. Only `restore` and `operator-error` open one all the same |
| `only-rows-changed` | Rows were changed, deleted or added, and the chain is whole | Section 1: no epoch. S1, unless `audit.row.noncanonical` is all there is; compare those rows with a backup. Does the backup have the row just as it is now? Then its **seal** is forged: with a yes from Hassan and Ali open one with `operator-error`, and write down why |
| `no-anchored-seal` | No seal is both intact and in the copy | Nothing vouches for this chain. Ask Hassan and Ali; do not go on alone |
| `backup-mismatch` | At the position of `--backup-head` the database holds another seal | Wrong Market or a typing error? If not, the restored database is not the one of the backup: S1 |
| `no-free-number` | Somebody planted many epoch numbers, in the copy or in the database | S1. More than 100 numbers in a row are taken in the copy, and nothing can delete them. Replace the write key, then ask Ali for a release with a higher `MAX_NUMBERS_READ`. No new bucket: it is empty, so nothing would vouch for the chain |
| `chain-changed` | The chain moved during the command | Is the worker stopped? Run it again |

## 6. A forged epoch row

Only the login of the operator commands and the owner of the database can add one. Then `audit.epoch.mismatch` comes at the
next check, because the copy does not have it or has another. Nobody can delete the row in the normal way, on purpose.
Save the evidence, replace the passwords, then restore to a moment before it (section 3). Who can insert an epoch **and** has
the write key of the bucket can forge both sides: the owner of the database with a stolen key, but also a single dishonest
operator, whose container holds both. That is why two people work here. Against it, only the operator log and the dates of
the objects are left: once a month compare each object under `genesis/` with an incident that somebody remembers.

## 7. Practise it

Once before the start with real data, and once a year, on a stack with invented data and a trial bucket: break a link as
the superuser of the database, watch the alert, do section 2, then restore a backup and do section 3. Note the time it took.
