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
| `audit.chain.broken`, `audit.chain.gap`, `audit.row.mismatch` | `broken-link` |
| A seal or checkpoint that the worker did not write: `audit.checkpoint.conflict`, `audit.seal.out-of-range`, `audit.seal.stalled` with a foreign seal | `foreign-seal` |
| `audit.seal.watermark-future` | `watermark-future` |
| The outside copy is ahead of the database and **nobody restored a backup**: the end was cut off | `rows-lost` |
| The database was restored from a backup | `restore` |
| We broke it ourselves, by hand | `operator-error` |

All but the last two are a break-in until the opposite is shown: S1, [incident-response.md](../incident-response.md) first.
An epoch does not remove the cause. While somebody else still has access, they can break the next one too.

A changed row stays changed. The new epoch seals what the row says **now**, if the row is above the last good seal. So
the evidence of step 2 is the only list of what is wrong.

Without the outside copy the command refuses (`no-outside-copy`): nothing shows which seal is genuine. Then a break
stays open until the copy is set up, and after a restore no epoch is needed.

## 2. After a break

1. Stop the worker: `dc stop worker`. The alarm outside rings after a day; that is right.
2. Save the evidence before you change anything. Write down each row and position it names:

   ```bash
   (umask 077; dc run --rm operator node dist/audit-verify.js --market AU --full > audit-before.json 2> audit-before.log)
   ```

   Exit `2` is expected. `3` means that it did not finish: run it again. Copy both files, a fresh backup and the logs of
   the worker into the incident folder.
3. Find and close the way in. Replace the passwords of the database logins when one was used
   ([leaked-secret.md](leaked-secret.md)).
4. Open the epoch:

   ```bash
   dc run --rm operator node dist/operator.js audit-chain-new-epoch --market AU --reason <code> --operator <your name>
   ```

   It makes a full check of its own first, so it takes as long as step 2. Keep the answer in the incident log.
5. Go on with section 4.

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
2. Start the worker: `dc up -d --no-build worker`. The log has seals within a minute.
3. `dc exec worker node dist/audit-verify.js --market AU --full` ends with `0`. `epoch` is the new one and `closedEpochs`
   lists the old one with the number of its rejected seals. Those are known: each full check logs them as
   `audit.seal.rejected-row`, as information. Is it not `0`? A changed row **below** the last good seal stays a finding for ever;
   that is meant so. Compare with the list of section 2.
4. The alarm outside says "OK" after that first clean full check. If a finding stays, it cannot: decide with Hassan how the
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
| `no-anchored-seal` | No seal is both intact and in the copy | Nothing vouches for this chain. Ask Hassan and Ali; do not go on alone |
| `backup-mismatch` | At the position of `--backup-head` the database holds another seal | Wrong Market or a typing error? If not, the restored database is not the one of the backup: S1 |
| `no-free-number` | The copy is flooded with epoch numbers | New bucket, [audit-anchor.md](audit-anchor.md) 8 |
| `chain-changed` | The chain moved during the command | Is the worker stopped? Run it again |

## 6. A forged epoch row

Only the login of the operator commands and the owner of the database can add one. Then `audit.epoch.mismatch` comes at the
next check, because the copy does not have it or has another. Nobody can delete the row in the normal way, on purpose.
Save the evidence, replace the passwords, then restore to a moment before it (section 3). Somebody who has the owner of the
database **and** the write key of the bucket can forge both sides. Against that, only the operator log and the dates of the
objects are left: the object was written at a time when no operator worked.

## 7. Practise it

Once before the start with real data, and once a year, on a stack with invented data and a trial bucket: break a link as
the superuser of the database, watch the alert, do section 2, then restore a backup and do section 3. Note the time it took.
