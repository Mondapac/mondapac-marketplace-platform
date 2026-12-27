# Runbook: the wrapping key of saved connections in AWS KMS

Part of [incident-response.md](../incident-response.md). Owner of the AWS account steps: Kazem
(devops-engineer). Reviewer: Hassan (security-tester). Not set up anywhere yet.

Keys of outside services that an admin saves in Settings > Connections are sealed in the database (ADR-0080). The key
that opens them is a KMS key of its own. The adapter is the one of [subject-keys-kms.md](subject-keys-kms.md);
this page says only what differs.

## Set up (once per Region Stack)

Follow "Set up" of [subject-keys-kms.md](subject-keys-kms.md) with these values:

| There | Here |
| --- | --- |
| alias `mondapac-<stack>-subject-keys` | `mondapac-<stack>-connection-keys` |
| purpose `subject-key-wrap.v1` | `connection-key-wrap.v1` |
| `SUBJECT_KEY_WRAPPER`, `SUBJECT_KEY_KMS_KEY_ARN` | `CONNECTION_KEY_WRAPPER`, `CONNECTION_KEY_KMS_KEY_ARN` |

- **Never the same key** as personal data: the application refuses to start with one ARN for both. Never the same key for two
  stacks: a copy of one stack's database would open on the other.
- The context in CloudTrail holds the Market (or `site`), the service code and the id of the set. No value.
- Normal use is small: one `Encrypt` per entered set, and one `Decrypt` per set and process at start and after a change. Set the
  alarm on `Decrypt` far lower than for personal data.
- Give the API and the worker the same two values. A process without them reads no saved key: those services are off there.

## When it fails

- **KMS does not answer:** a running process keeps the keys it holds; a process that starts has none, tries again every 15
  seconds, and logs `connections.not-opened` with the service. Nothing falls back to the environment.
- **The key is disabled or deleted:** the saved sets cannot be read. Enter the keys again under the new wrapping key.
- **Leaked use:** see "A key saved in the admin panel" in [leaked-secret.md](leaked-secret.md).
