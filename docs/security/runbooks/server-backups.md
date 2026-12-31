# Runbook: what the server backups need in AWS

Part of [incident-response.md](../incident-response.md). Owner of the AWS account steps: Kazem
(devops-engineer). Reviewer: Hassan (security-tester). Decision: ADR-0087. How the backups work and how to
restore: `apps/docs/src/content/docs/developers/operation/backup.md`.

Do this once, before the raw version 1 starts for real. The online demo runs without it, except step 1.
Region `ap-southeast-2` everywhere. `<account>`, `<server ip>` and the bucket names are yours to fill in.

## 1. The bucket of the files (pictures, documents)

It exists already for the API. Add:

- Bucket Versioning: **on**. A deleted or replaced file is then kept as an older version.
- Lifecycle rule for the whole bucket: delete noncurrent versions after 35 days, remove expired delete markers.
- The role of the server has `s3:GetObject`, `s3:PutObject`, `s3:DeleteObject` and `s3:ListBucket`, and **not**
  `s3:DeleteObjectVersion` nor `s3:PutBucketVersioning`.

## 2. The bucket of the backups

1. Create it with **Object Lock on** (this also turns versioning on). Block all public access. Default encryption
   SSE-S3.
2. Object Lock, default retention: **Compliance, 30 days**. Nobody can delete a backup earlier, the account's owner
   included. Check the number twice: it cannot be taken back for what is already stored.
3. Lifecycle rule for the whole bucket: expire current versions after **35 days**, delete noncurrent versions
   1 day later, remove expired delete markers, and abort unfinished multipart uploads after 2 days.
4. Bucket policy. The role of the server, which the API and the worker use, gets nothing here:

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       {
         "Sid": "OnlyHttps",
         "Effect": "Deny",
         "Principal": "*",
         "Action": "s3:*",
         "Resource": ["arn:aws:s3:::<backup bucket>", "arn:aws:s3:::<backup bucket>/*"],
         "Condition": { "Bool": { "aws:SecureTransport": "false" } }
       },
       {
         "Sid": "NotTheAppsOfTheServer",
         "Effect": "Deny",
         "Principal": { "AWS": "arn:aws:iam::<account>:role/<instance role>" },
         "Action": "s3:*",
         "Resource": ["arn:aws:s3:::<backup bucket>", "arn:aws:s3:::<backup bucket>/*"]
       }
     ]
   }
   ```

## 3. The user of the backups

An IAM user `mondapac-backup` without console access, with one access key and only this policy:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "AddAndRead",
      "Effect": "Allow",
      "Action": ["s3:PutObject", "s3:GetObject", "s3:AbortMultipartUpload"],
      "Resource": "arn:aws:s3:::<backup bucket>/database/*",
      "Condition": { "IpAddress": { "aws:SourceIp": "<server ip>/32" } }
    },
    {
      "Sid": "List",
      "Effect": "Allow",
      "Action": "s3:ListBucket",
      "Resource": "arn:aws:s3:::<backup bucket>",
      "Condition": { "IpAddress": { "aws:SourceIp": "<server ip>/32" } }
    }
  ]
}
```

Why a key and not the role of the server: with the role, a break-in in the API could read every past state of
the database. The key is only in `.env.production` and in the backup container. The server needs a fixed
address (Elastic IP) for the condition, and its network no S3 gateway endpoint: through one, S3 does not see
that address. When it moves, change the condition, or a restore there is refused.
`s3:GetBucketVersioning` and the reading of old versions are left out on purpose. A leaked key: make a second one, put it on the server, then delete the first.

## 4. The alarm

1. CloudWatch log group `mondapac-backup`, kept for 90 days.
2. The role of the server may write to it (the Docker service of the host sends the lines):
   `logs:CreateLogStream` and `logs:PutLogEvents` on `arn:aws:logs:ap-southeast-2:<account>:log-group:mondapac-backup:*`.
3. Metric filter on the group: pattern `{ $.msg = "backup.healthy" }`, namespace `Mondapac`, metric
   `BackupHealthy`, value `1`, no default value.
4. SNS topic `mondapac-alarms` with the email addresses of two people. Each confirms the email AWS sends.
5. Alarm: `BackupHealthy`, statistic Sum, period 30 minutes, lower than 1, 1 of 1 periods, **treat missing data as
   breaching**, action: the topic, also for OK.
6. Prove it: `docker compose ... stop backup`, wait for the email (about 35 minutes), start it again.

The API and the worker can use the role of the server too, so a break-in there could write `backup.healthy` itself
and hide a failure. Accepted: look once a month, from outside, at the age of the newest object in the bucket.

## 5. The key of the personal data

Follow [subject-keys-kms.md](subject-keys-kms.md). Its policy lets nobody schedule the deletion of the key.
Without this key a restored database holds no readable personal data.

## 6. Outside AWS

`.env.production` and `server-config` are in no backup, on purpose. Keep a copy in the password store of
the company, and renew it after each change. A restore needs both, above all `STACK_SECRET` (ADR-0084): it and the
KMS key stay the same after a loss (a new `STACK_SECRET` only after a break-in), and neither is stored in the backup.

## 7. On the server

Copy `docker-compose.backup.yml` and `scripts/backup/archive-wal.sh` (with its right to run) to the folder of the
server, fill in the `BACKUP_` lines of `.env.production`, and start as the documentation page says. The firewall
rule of [subject-keys-kms.md](subject-keys-kms.md) step 5 already keeps this container away from the role.

Cost, estimated for a database of a few hundred megabytes: about 1 USD a month, most of it for the many small
uploads (the report for the admin panel alone makes one every five minutes). Ten alarms and 5 GB of logs a month are free.
