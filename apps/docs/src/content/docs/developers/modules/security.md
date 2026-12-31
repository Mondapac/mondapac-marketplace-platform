---
title: security
description: Rules that watch the security events, the alerts they open, and the activity log of the admin panel.
reviewed: 2026-12-31
covers:
  - module:security
sources:
  - apps/api/src/modules/security/domain/severity.ts
  - apps/api/src/modules/security/contracts/permissions.ts
  - apps/api/src/modules/security/domain/audit-log-fields.ts
  - apps/api/test/contracts/audit-coverage.contract.spec.ts
  - apps/api/src/modules/security/domain/audit-integrity.ts
  - apps/api/src/platform/audit/audit-finding-policy.ts
---

Every module writes **security events**: a sign-in that failed, a role that changed, a refused request. `security` reads them, looks for patterns and opens an alert. It is the engine of the **Security centre** in the admin panel.

It also answers the **activity log**: who did what, and when, across every module.

It does not block anybody. Limits and refusals belong to the platform code and to `identity`.

## Main ideas

- <i class="i-list-checks"></i> **Rule.** A pattern to look for, with a severity. Rules are code, so every change is reviewed. This page does not repeat them.
- <i class="i-alert-triangle"></i> **Alert.** A rule matched. An alert is open, then acknowledged by somebody, then resolved with a reason.
- <i class="i-flag"></i> **Severity.** S1 is critical and is for now, also at night. S2 is high, S3 medium, S4 low.
- <i class="i-users"></i> **On-call list.** Who is told, in which order.

## The activity log

Every module writes an **audit record** when somebody changes something. `security` reads those records for the admin panel: a list, and one record in full. The page is **Audit Logs › Activity**.

- **Who may read it.** A role with the protected permission `security.audit-log.view`: Platform Administrator, or a role to which a Platform Administrator gave it.
- **The list** shows the time, the person, the action, the record it is about and the names of the changed fields. It never shows a value. The filters are time, person, kind of actor, module, area, action, seller, record and request. The total stops at 10,000. One more route gives the choices of those filters with their names, and saved filters live in `lists` under `admin.security.audit-log`.
- **One record** also shows the values from before and after. An amount, a rate, points and a postcode need the permission of the module they come from; without it the answer says `withheld`. Session ids are never shown.
- **The file.** `POST security/admin/audit-log/export` gives the chosen records (up to 200) or all that match the filters (up to 10,000) as CSV or XLSX. It needs the protected permission `security.audit-log.export` beside the one for viewing, and a new two-step code each time. A file has the values too, by the same rule as one record. It writes one record with the format and the number of rows. If `identity` does not answer with the names of the team, there is no file: without a name, an admin would read as a customer.
- **Reading is recorded too.** Opening the list writes one record for each admin in an hour. Opening a record writes one for each admin and record in an hour. An admin can open 300 records in an hour.

A new audit action with an amount, a rate, points or a postcode needs a line in `AUDIT_VALUE_KEYS`. Any other new whole number goes on the list `audit-plain-numbers.json`. A test fails when one is missing.

A new audit action also needs words, or a test fails. Write them in `apps/admin/messages/en.json` under `code-words`: the action, such as "Changed a seller's commission", and a name for a new target type or a new field. The search and the filters of the list read the same words. The file `audit-areas.ts` gives each action its area, and says which actions are a view, an export or a refusal.

A use case that changes something must write an audit record. `pnpm test` follows every use case, and fails for one that changes something and writes no record. Write the record then. Sometimes there is a good reason not to: the use case only counts, or saves a draft. Then add its name under that reason in `apps/api/test/contracts/audit-coverage.json`. Money, access and personal data always get a record.

## The checks of the audit log

The worker seals the audit records in a chain and checks that chain: every hour from the last checkpoint, and once a day in full. `security` shows the results on the page **Audit Logs › Integrity**.

- **What the last checks found.** The answer has a state: `findings`, `never`, `overdue`, `unfinished`, `cleared` or `nothing-found`. It is a report kept in the same database, so a page may say "the last check found nothing" with the age of the check. It must not say that the log is intact.
- **Check now.** An admin asks for a full check. The worker starts it within seconds. One request can be open at a time, and one an hour. Asking is recorded in the audit log.
- **Permissions.** `security.audit-integrity.view` to see the results and `security.audit-integrity.run` to ask for a check. Only a Platform Administrator has them.
- **The list.** `GET security/admin/audit-integrity/checks` gives every check, with filters for time, kind, result, finding, severity and who started it. One more route gives one check with its findings, each with its record and its alert. Findings are not tied to a check: the findings of a check are the ones that were open while it ran.
- **The file.** `POST security/admin/audit-integrity/checks/export` gives the checks as CSV or XLSX, 10,000 at most. It needs a new two-step code and is recorded.
- **Sealing and the copy outside.** The main answer also says how sealing stands and what the last comparison with the copy outside the server said.
- **Alerts.** A new problem opens one alert, not one every hour. If the log may have been changed, the alert comes again every day until a full check no longer finds the problem.
- **A new chain.** After a break or a restore, an operator opens a new part of the chain on the server. That raises an alert and leaves a record, **Opened a new chain of the audit log**.

A new code of a finding needs a severity in `apps/api/src/platform/audit/audit-finding-policy.ts`, or the build fails. It also needs words in `apps/admin/messages/en.json` under `audit-integrity.finding`, and its place in `FINDING_TYPES` of `apps/admin/src/audit-integrity/types.ts`.

## What talks to it

- The [admin panel](/api/reference/security/admin/): **Security › Alerts**. Seeing and answering are two permissions.
- The [activity log](/api/reference/security/admin/), for the page **Audit Logs › Activity**, and the checks of the audit log, for the page **Audit Logs › Integrity**.
- The home page of the admin panel shows how many alerts are open.

Events are written through the platform's writer for security events, not by a call to this module.

## Work in the background

One job applies the rules every minute, a second sends the messages of new alerts, and a third sends a summary of the less urgent ones.

## Example

Somebody tries many passwords against one admin account. `identity` slows the sign-in down and writes an event for each try. The job sees the pattern and opens one alert, not twenty. The person on call gets a message, presses **Acknowledge**, follows the runbook and resolves the alert with what they found.

## When you change it

- The security tester reviews every change of a rule. A test holds a copy of the rules, so a change is always visible in the pull request.
- A new event type goes into the closed list of event types first, in `apps/api/src/platform/security-events`.
- Never put a password, a code or a whole address into an event.
- Do not write the numbers of a rule in a document, a commit message or a ticket that others can read.

## If something goes wrong

| You see | Look at |
| --- | --- |
| The page says that the rules have not run lately | The worker is down. Treat this as urgent |
| An alert opened but no message came | The timeline of the alert says what was sent and what failed |

What people do with an alert is on [Incident response](/developers/operation/incident-response/).
