# Runbook: the subject-key wrapping key in AWS KMS

Part of [incident-response.md](../incident-response.md). Owner of the AWS account steps: Kazem
(devops-engineer). Reviewer: Hassan (security-tester).

Context: platform-foundations design 4 (row 10, "one regional wrapping key"). Every person's
personal fields are encrypted with their own data key (`platform/subject-keys/`); the data key is
stored in `platform.subject_keys` only wrapped by the Region Stack's wrapping key. In a deployed
stack (staging included) that key is an AWS KMS key, used by
`apps/api/src/platform/subject-keys/kms-key-wrapper.ts` (`SUBJECT_KEY_WRAPPER=kms`). The local
stand-in (`local-key-wrapper.ts`) refuses any NODE_ENV but an explicit development or test.

## What the adapter does

- `wrap`: `kms:Encrypt` of the 32-byte data key under the configured key ARN, with the encryption
  context `mondapac:purpose=subject-key-wrap.v1`, `mondapac:market`, `mondapac:subject`,
  `mondapac:key-version`. Stored as `kms1.<base64url blob>`; `wrapping_key_id` is the key ARN.
- `unwrap`: `kms:Decrypt` naming the same key ARN and the same context. A row moved to another
  subject, Market or key version does not decrypt. A row of another key (the local stand-in
  included) is refused without calling KMS.
- Start-up: `kms:DescribeKey` (enabled, `SYMMETRIC_DEFAULT`, `ENCRYPT_DECRYPT`, customer managed,
  origin `AWS_KMS`, single-Region, same ARN), then one wrap and unwrap of a random key under the
  Market `start-up-probe` (two CloudTrail events per start). Any failure stops the process.
- Errors: a bad blob or binding is `SubjectKeyIntegrityError('unwrap')`; KMS unreachable, throttled,
  access denied or a disabled key is `KeyWrapperUnavailableError`. Neither is ever an erasure,
  and neither carries the key or an AWS message (the error name only).
- No unwrapped-key cache (PF 4 guarantee 9): one Decrypt per data operation, so a list of 50
  people is 50 KMS calls. 2 attempts, 1 s connect and 2 s request timeouts (about 6 s at worst).
  A per-request cache is FE-20261220-subject-keys-unwrap-cache.
- Only one key ARN is accepted. A row wrapped by another key, including rows the local stand-in
  wrapped, fails as `SubjectKeyIntegrityError`. A re-wrap command is
  FE-20261220-subject-keys-kms-rewrap; until it exists, a stack that switches from `local` to
  `kms` starts from an empty database (staging: drop and re-create it, then load ops data).
- The encryption context is written to CloudTrail in clear: ids only (Market code, subject
  UUID, key version), never personal data. The UUID is pseudonymous, not anonymous (orders map
  it to a person while they exist). Destroying a person's key (erasure) does not remove their
  UUID from CloudTrail; CloudTrail Event history keeps 90 days and is readable by the account's
  administrators only. A trail to S3, if one is added, must get a retention of its own and the
  same reader limit.

## Set up (once per Region Stack)

1. KMS console, region `ap-southeast-2`: Create key, Symmetric, Encrypt and decrypt, single-Region,
   key material origin KMS. Alias `alias/mondapac-<stack>-subject-keys` (for people; the app uses
   the ARN, never the alias). Key administrators: the admin group only. Key users: none here
   (granted by the role policy in step 2).
2. Key policy: replace the default (which lets every IAM principal with `kms:Decrypt` in the
   account use the key) with one that separates duties. Administrators manage the key but never
   use it; only the stack's instance role uses it:

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       {
         "Sid": "AccountManagesNotUses",
         "Effect": "Allow",
         "Principal": { "AWS": "arn:aws:iam::<account>:root" },
         "Action": [
           "kms:Describe*",
           "kms:Get*",
           "kms:List*",
           "kms:CreateAlias",
           "kms:Put*",
           "kms:Update*",
           "kms:Enable*",
           "kms:Disable*",
           "kms:Revoke*",
           "kms:TagResource",
           "kms:UntagResource",
           "kms:CancelKeyDeletion",
           "kms:RotateKeyOnDemand"
         ],
         "Resource": "*"
       },
       {
         "Sid": "OnlyTheStackRoleUses",
         "Effect": "Allow",
         "Principal": { "AWS": "arn:aws:iam::<account>:role/<instance role>" },
         "Action": ["kms:Encrypt", "kms:Decrypt"],
         "Resource": "*",
         "Condition": {
           "StringEquals": { "kms:EncryptionContext:mondapac:purpose": "subject-key-wrap.v1" }
         }
       },
       {
         "Sid": "StackRoleChecksKey",
         "Effect": "Allow",
         "Principal": { "AWS": "arn:aws:iam::<account>:role/<instance role>" },
         "Action": "kms:DescribeKey",
         "Resource": "*"
       }
     ]
   }
   ```

   Nobody has `kms:ScheduleKeyDeletion`: without this key even a perfect backup of the database holds no
   readable personal data, so whoever wants to delete it must first change the policy.
   The account principal keeps `kms:PutKeyPolicy`, so the key can never become unmanageable,
   but an administrator who wants to decrypt must first change the policy, which CloudTrail
   records (alarm on `PutKeyPolicy`, step 6). The key policy alone already lets the role use the
   key (same account), so its purpose condition is the one that counts. Optionally also add this
   inline policy to the instance role, which documents the use on the role side
   (staging: `mondapac-staging-ec2-ssm`):

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       {
         "Sid": "SubjectKeyWrap",
         "Effect": "Allow",
         "Action": ["kms:Encrypt", "kms:Decrypt"],
         "Resource": "<key ARN>",
         "Condition": {
           "StringEquals": { "kms:EncryptionContext:mondapac:purpose": "subject-key-wrap.v1" }
         }
       },
       {
         "Sid": "SubjectKeyCheck",
         "Effect": "Allow",
         "Action": "kms:DescribeKey",
         "Resource": "<key ARN>"
       }
     ]
   }
   ```

   No `kms:*`, no `kms:CreateGrant`, no `kms:ScheduleKeyDeletion` for the role. The purpose
   condition guards against mistakes (another feature reusing the key), not against an attacker
   holding the role, who can send any context.

3. Turn on automatic key rotation (yearly). The ARN does not change and old blobs still decrypt.
4. Set on the API and worker containers (both read subject keys):
   `SUBJECT_KEY_WRAPPER=kms` and `SUBJECT_KEY_KMS_KEY_ARN=<key ARN>`. No AWS key pair: the
   instance role is the only credential. On EC2 set the instance metadata hop limit to 2 so
   containers can reach the role (IMDSv2 required). This gives the role to every container on the
   host and to any SSRF in any of them: keep only the API, the worker and their own sidecars on
   the host with the role, and rely on the alarms of step 7. Anyone who can open an SSM session
   on that host (`ssm:StartSession`) can use the role, and so decrypt every person's key: treat
   SSM session access to the host as key use, and grant it to the key administrators only.
   The application also refuses to start with `kms` while `AWS_ACCESS_KEY_ID`, `AWS_PROFILE`,
   `AWS_WEB_IDENTITY_TOKEN_FILE` or `AWS_ENDPOINT_URL(_KMS)` is set, so a stray variable cannot
   send data keys to another identity or endpoint.
5. With the hop limit of 2 every container of the host could ask for the role. On the single-host setup
   (`docker-compose.prod.yml`) let only `api` and `worker` reach the metadata address; that file gives
   them fixed IPs. As root, `/etc/systemd/system/metadata-firewall.service`:

   ```ini
   [Unit]
   Description=Only the API and the worker may ask for the instance role
   After=docker.service
   BindsTo=docker.service

   [Service]
   Type=oneshot
   RemainAfterExit=yes
   ExecStart=/bin/sh -ec 'iptables -I DOCKER-USER -d 169.254.169.254 -j DROP; for ip in 172.30.10.20 172.30.20.20 172.30.20.21 172.30.20.22; do iptables -I DOCKER-USER -s $ip -d 169.254.169.254 -j RETURN; done'
   ExecStop=/bin/sh -c 'for ip in 172.30.10.20 172.30.20.20 172.30.20.21 172.30.20.22; do iptables -D DOCKER-USER -s $ip -d 169.254.169.254 -j RETURN; done; iptables -D DOCKER-USER -d 169.254.169.254 -j DROP'

   [Install]
   WantedBy=docker.service
   ```

   `systemctl daemon-reload && systemctl enable --now metadata-firewall`. Then check, also after a
   restart of the host: this must end with an error after three seconds, for `web`, `seller` and `admin`:

   ```bash
   docker compose --env-file .env.production -f docker-compose.prod.yml exec web \
     node -e "fetch('http://169.254.169.254/latest/', { signal: AbortSignal.timeout(3000) }).then(() => console.log('OPEN: the rule is missing'))"
   ```

6. Start the API: the log must not show `subject-keys.local-stand-in`; a misconfiguration stops
   start-up with `KeyWrapperMisconfiguredError` naming the problem. Deployed stacks run with
   `NODE_ENV=production`: with any other value the default `local` could start silently.
7. Alarms (CloudTrail to CloudWatch, or EventBridge rules): any `PutKeyPolicy`, `DisableKey`,
   `ScheduleKeyDeletion` or `CreateGrant` on the key; any `Decrypt` by a principal other than
   the instance role; `Decrypt` volume far above the daily normal; and in the application logs,
   a rate of `KeyWrapperUnavailableError` above zero for five minutes.

Cost (AWS pricing page, read 20 Dec 2026): 1 USD a month per key, plus about 1 USD a month for
each of the first two rotations; requests beyond the 20,000 free a month cost 0.03 USD per 10,000.

## Disaster recovery

The key is single-Region and its material cannot be exported: losing it (deletion, a lost
account) loses every person's personal data in the Market. Disabling is reversible; deletion is
not. A second-region copy or another recovery path is an open decision for Kazem before
production (FE-20261220-subject-keys-kms-dr). Until then: deletion protection is a key policy
without `kms:ScheduleKeyDeletion`, the 30-day waiting period and the `ScheduleKeyDeletion` alarm.

## A prepared database

A first database can be built and checked on a computer and then moved to an empty server (ADR-0083). There
the public stand-in key wrapped its data keys. On the server, one command wraps them again with the KMS key.

1. Keep the copy secret from the start. **Whoever holds the copy can read what is sealed in it**, also
   later, because the data keys stay the same: for example the authenticator secrets of its accounts.
   Encrypt the file, send it by a private way, and delete every copy when the server runs: the file, the
   database on the computer it came from, and there also `.local/pilot-backups` and
   `.local/ops-data/<Market>.json` (it lists the sample sellers' passwords).
2. Restore it into the empty database, before the API or the worker starts for the first time, and put the
   rights of the database back (`scripts/ops-data/PILOT.md`). Run `migrate`.
3. Copy the files of the object store to the bucket with the same names, for example
   `aws s3 sync objects s3://<bucket>/`.
4. `STACK_SECRET` must be set in `.env.production` (ADR-0084). Take the keys over, then start everything:

   ```bash
   set -o pipefail
   docker compose --env-file .env.production -f docker-compose.prod.yml run --rm --no-deps operator \
     node dist/operator.js adopt-local-keys --market AU --operator <your name> 2>&1 | tee -a adopt-local-keys.log
   ```

   The `api` container must not run yet: a server that was used before the takeover is refused. Without the
   bucket of the audit log the command needs `OPERATOR_LOG=stderr`
   ([operator-commands.md](operator-commands.md)).

   It answers `"outcome":"complete"` with the number of keys. All keys change or none. A second run says
   `"adopted":0`. Any other answer: change nothing by hand, keep the server closed and ask.

5. Sign in. Then, in this order, change the password, set the authenticator up again and make new backup
   codes: from that moment the copy no longer opens that account. Do the same for every other account of the
   copy whose password was chosen before the move, the sellers' accounts included, or close it.

It is only for sample data and the first admin. A database with real customers is never moved this way.

## Never do

- Never schedule deletion of the key while any `subject_keys` row names it: every person's
  personal data would become unreadable for ever (an unplanned erasure of the whole Market).
  If deletion is ever planned, disable the key first and watch for errors for at least the
  30-day waiting period.
- Never point a stack at another stack's key; never reuse a staging key in production.
- Never move a database dump of one stack into another: the rows will not unwrap there (by design).
  The one exception is a database that was prepared on a computer: see "A prepared database" (ADR-0083).

## Incidents

- Start-up fails with `KeyWrapperMisconfiguredError`: read the reason (state, usage, ARN,
  `AccessDeniedException`). Fix the key or the role policy; never fall back to `local`.
- `KeyWrapperUnavailableError` in the logs: KMS throttling or an outage. Personal-field reads and
  sign-ups fail while it lasts; nothing is lost. Check the AWS Health dashboard and CloudTrail.
- Suspected key misuse: CloudTrail `Decrypt` events for the key, filtered by the encryption
  context. Disabling the key stops all access at once (and stops the platform).
