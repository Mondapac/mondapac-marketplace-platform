# Runbook: operator commands

Part of [incident-response.md](../incident-response.md). Owner: Kazem (devops-engineer). Reviewer: Hassan
(security-tester). Design: `docs/design/domain/platform-audit.md` 9.2.

An operator command acts for a whole Market without a signed-in admin: the first admin, the reset of an admin's
two-step sign-in, a new epoch of the audit log. So before it acts, it writes one line to the **operator log**, outside
the database. When that line cannot be written, the command does nothing.

## 1. Run one on a server

`dc` stands for `docker compose --env-file .env.production -f docker-compose.prod.yml`, with
`-f docker-compose.backup.yml` when the automatic backups are on.

```bash
dc run --rm operator node dist/operator.js <command> --market AU --operator <your name>
dc run --rm operator node dist/identity-admin.js <command> --market AU --email <address> --operator <your name>
```

- `--operator` is **your own** name in small letters, such as `dana.k`; no email address. On a server it is required,
  because in a container every operator is the same system user. Nothing proves it: who may open a shell on the server
  is the control. Keep that list short.
- Only one at a time: the container has a fixed address.
- Exit `0` done, `2` declined by the command (its code is in the answer), `1` refused: usage, settings, database
  role, or the operator log.
- The answer is one JSON line with a `correlationId`. The operator log and the audit row have the same one.
- Never run them in the `api` container of a server. That container has no operator log, so they refuse.

The container signs in to the database as `mondapac_operator_login`. No other login may open an epoch of the audit
log, and this one may not write seals.

## 2. Where the operator log is

| The server has | The line goes to |
|---|---|
| The outside copy of the audit log ([audit-anchor.md](audit-anchor.md)) | An object `audit-anchors/operator-log/<date>/<time>-<correlation id>` in that bucket. Nobody can change or delete it for seven years |
| No outside copy, and `OPERATOR_LOG=stderr` in `.env.production` | The terminal. Keep it: add `2>&1 \| tee -a operator.log`. Only while the server holds no real data. With the six `AUDIT_ANCHOR_` lines this setting is refused |
| Neither | Nowhere: every operator command refuses |

A line has the time, your name, the system user, the host, the command, the Market and the correlation id. It never has a
value you typed, such as an email address.

Read it as an administrator of the anchor account, in CloudShell (`A` in [audit-anchor.md](audit-anchor.md)):

```bash
aws s3 ls --recursive s3://<bucket>/audit-anchors/operator-log/
```

## 3. Once a month, and in every incident

Compare both sides. Every line has a reason that somebody remembers, and every audit row of an operator command has its line:

```sql
SELECT occurred_at, market_id, action, correlation_id FROM platform.audit_log
 WHERE actor_type = 'SYSTEM' AND occurred_at > now() - interval '32 days'
   AND action IN ('platform.audit.epoch-opened', 'identity.second-factor.reset', 'identity.invitation.issued')
 ORDER BY occurred_at;
```

A row without a line means that somebody acted around the commands: S1. A line without a row is a command that was declined
or stopped, or a write key that somebody abused (the key can add lines, never change one).
