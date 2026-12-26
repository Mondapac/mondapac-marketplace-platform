# ADR-0076: Law and Tax Rules Are Dated Settings an Admin Changes

**Status:** Accepted, 2026-12-26 (owner decision). The project owner ordered that every number and choice a law
or an adviser sets is changed by a platform admin with a two-step code, without a release, and chose the notice
times of decision 3 the same day. Design: `design/admin/law-rules/law-rules-v2-fa.html` (project files),
reviewed by Ali, Hassan and Mojtaba.
**Supersedes in part:** ADR-0026 decisions 6 and 9 and ADR-0042 decisions 4 and 7 (a dated value may live in
`settings` when it is a law rule); ADR-0073 decision 6.2, last sentence (the invoice limits are no longer only
in Market configuration).
**Keeps:** ADR-0073 for rates, GST statuses and adviser answers; ADR-0060; ADR-0018 (step-up).

## Context
- Numbers a law sets were spread over the Market file and constants. A new law needed a release on the right day.
- A setting of ADR-0042 takes effect at once, has no start date and holds one value. A law starts on a date, and
  two limits of one law must change together.
- A wrong number here deletes evidence for good, or leaves a buyer without an invoice.

## Decision

### 1. One registry, one table
1. A **rule** is a named set of values, declared in `settings/domain/law-rules.ts` with the limits of each value. The
   first are `invoice-limits`, `tax-year` and `gst-evidence`.
2. `settings.law_rule_versions` holds one row per change: the whole rule, from a start on. "In force" is worked out,
   never stored. A CHECK holds the names and limits of the registry; a database test compares the two.
3. The live versions of a rule are one chain: each names the one it follows and starts after it.
4. No row means the Market file's value, which is only the **starting value**. One adapter reads it there; a test
   refuses any other reader.
5. Only what the code can do is a rule. A new way to calculate is added by the change that builds it.

### 2. Changing a rule
1. The admin sees a preview, then schedules exactly that with a reason and a two-step code bound to it: the rule,
   the values, the start and the version it follows. If any of these moved, the code does not fit.
2. There are no drafts. A change is cancelled until one minute before its start, the last of the chain first, and never
   edited. Rows are never deleted, by rights and by trigger, for the owner of the table too.
3. Keys `settings.law-rules.view` and `.manage` are protected. While "Second admin required" is on, no rule changes,
   because this page has no step for a second admin yet.

### 3. Notice
1. A change that takes something away starts at least 72 hours after it is decided, and one that shortens how long
   records are kept 30 days after. The server works this out from the values, never the panel.
2. Every admin who may cancel it gets a bell notice when it is scheduled.

### 4. Reading a rule
1. Modules read `SETTINGS_FACADE.lawRule(context, rule)` before their unit, at the moment the rule is said to apply,
   and keep with the record what was decided. Nothing already decided changes.
2. A damaged row or a failed read is an error, never the Market file's value. A clean-up then deletes nothing.
3. `settings` does not read the modules that use a rule.

### 5. Not here
GST rates, GST statuses, adviser answers (ADR-0073); commission and payout terms, which are business decisions;
switches of refunds; anything `evaluateClaim` reads (ADR-0012); limits that keep the platform safe.

## Consequences
- Changing the law's number is a form and a date. A law beyond a limit, or a new method, is still a release.
- Each new rule costs a registry entry, a new CHECK and its words. Two such changes at once must take in each
  other's CHECK.
- A reader has one more read and one more way to fail, and must say what it then does not do.

## Alternatives considered
- **One settings row per number:** two limits of one law could be changed apart, and there is no start.
- **A dated table in each module:** six editors, histories and guards for the same thing. Tax rates keep theirs,
  because a version there holds every category.
- **Falling back to the Market file on a failure:** it would quietly apply the old law.
