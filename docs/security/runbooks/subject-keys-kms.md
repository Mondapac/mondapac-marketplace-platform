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
- Start-up: `kms:DescribeKey` (enabled, `SYMMETRIC_DEFAULT`, `ENCRYPT_DECRYPT`, same ARN), then
  one wrap and unwrap of a random key. Any failure stops the process.
- Errors: a bad blob or binding is `SubjectKeyIntegrityError('unwrap')`; KMS unreachable, throttled,
  access denied or a disabled key is `KeyWrapperUnavailableError`. Neither is ever an erasure,
  and neither carries the key or an AWS message (the error name only).
- No unwrapped-key cache (PF 4 guarantee 9): one Decrypt per data operation. 3 attempts,
  2 s connect and 5 s request timeouts.
- The encryption context is written to CloudTrail in clear: ids only (Market code, subject
  UUID, key version), never personal data.

## Set up (once per Region Stack)

1. KMS console, region `ap-southeast-2`: Create key, Symmetric, Encrypt and decrypt, single-Region,
   key material origin KMS. Alias `alias/mondapac-<stack>-subject-keys` (for people; the app uses
   the ARN, never the alias). Key administrators: the admin group only. Key users: none here
   (granted by the role policy in step 2).
2. Key policy stays the default (account root principal), so IAM policies decide. Add this
   inline policy to the instance role of the stack (staging: `mondapac-staging-ec2-ssm`):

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
       { "Sid": "SubjectKeyCheck", "Effect": "Allow", "Action": "kms:DescribeKey", "Resource": "<key ARN>" }
     ]
   }
   ```

   No `kms:*`, no `kms:CreateGrant`, no `kms:ScheduleKeyDeletion` for the role.
3. Turn on automatic key rotation (yearly). The ARN does not change and old blobs still decrypt.
4. Set on the API and worker containers (both read subject keys):
   `SUBJECT_KEY_WRAPPER=kms` and `SUBJECT_KEY_KMS_KEY_ARN=<key ARN>`. No AWS key pair: the
   instance role is the only credential. On EC2 set the instance metadata hop limit to 2 so
   containers can reach the role (IMDSv2 required).
5. Start the API: the log must not show `subject-keys.local-stand-in`; a misconfiguration stops
   start-up with `KeyWrapperMisconfiguredError` naming the problem.

Cost (AWS pricing page, read 20 Dec 2026): 1 USD a month per key, plus about 1 USD a month for
each of the first two rotations; requests beyond the 20,000 free a month cost 0.03 USD per 10,000.

## Never do

- Never schedule deletion of the key while any `subject_keys` row names it: every person's
  personal data would become unreadable for ever (an unplanned erasure of the whole Market).
  If deletion is ever planned, disable the key first and watch for errors for at least the
  30-day waiting period.
- Never point a stack at another stack's key; never reuse a staging key in production.
- Never move a database dump of one stack into another: the rows will not unwrap there (by design).

## Incidents

- Start-up fails with `KeyWrapperMisconfiguredError`: read the reason (state, usage, ARN,
  `AccessDeniedException`). Fix the key or the role policy; never fall back to `local`.
- `KeyWrapperUnavailableError` in the logs: KMS throttling or an outage. Personal-field reads and
  sign-ups fail while it lasts; nothing is lost. Check the AWS Health dashboard and CloudTrail.
- Suspected key misuse: CloudTrail `Decrypt` events for the key, filtered by the encryption
  context. Disabling the key stops all access at once (and stops the platform).
