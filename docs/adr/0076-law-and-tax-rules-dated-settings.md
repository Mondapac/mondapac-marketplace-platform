# ADR-0076: Law and Tax Rules Are Dated Settings an Admin Changes

**Status:** Accepted, 2026-12-26 (owner decision). The project owner ordered that every number and choice a law
or an adviser sets is changed by a platform admin with a two-step code, without a release, and chose the notice
times of decision 3 the same day. Design: `design/admin/law-rules/law-rules-v2-fa.html` (project files),
reviewed by Ali, Hassan and Mojtaba.
**Supersedes in part:** ADR-0026 decision 6 and ADR-0042 decision 4 (a dated value may live in `settings` when it
is a law rule); ADR-0073 decision 6.2, last sentence (the invoice limits are no longer only
in Market configuration).
**Keeps:** the lists of what is never a setting (ADR-0026 decision 9, ADR-0042 decision 7); ADR-0073 for rates, GST statuses and adviser answers; ADR-0060; ADR-0018 (step-up).

## Context
- Numbers a law sets were spread over the Market file and constants. A new law needed a release on the right day.
- A setting of ADR-0042 takes effect at once, has no start date and holds one value. A law starts on a date, and
  two limits of one law must change together.
- A wrong number here deletes evidence for good, or leaves a buyer without an invoice.

## Decision

### 1. One registry, one table
1. A **rule** is a named set of values, declared in `settings/domain/law-rules.ts` with the limits of each value. The
   first are `invoice-limits`, `tax-year` and `tax-status-evidence`; `platform-discount-tax`, `commission-tax` and `commission-returned`
   followed (ADR-0073, addendum of 2026-12-26 and note on PR 3.4), then `seller-registration-warning` and `buying-gate` (its addenda of 2026-12-27), and `own-tax-costs` (its addendum of 2026-12-30). A value is a whole number or one of a few named options, each built in code.
2. `settings.law_rule_versions` holds one row per change: the whole rule, from a start on. "In force" is worked out,
   never stored. One CHECK per rule holds the names and limits of the registry; a database test compares the two.
3. The live versions of a rule are one chain: each names the one it follows and starts after it.
4. No row means the Market file's value, which is only the **starting value**. One adapter reads it there; a test
   refuses any other reader.
5. Only what the code can do is a rule. A new way to calculate is added by the change that builds it.
6. Stored versions never change, so **limits only widen and the fields of a rule stay as they are**. Another shape is
   another rule. Names are neutral: `tax-status-evidence`, not the tax of one country. Limits are the same for every
   Market; one that needs less than Australia's five years widens them.

### 2. Changing a rule
1. The admin sees a preview, then schedules exactly that with a reason and a two-step code bound to it: the rule,
   the values, the start and the version it follows. If any of these moved, the code does not fit.
2. There are no drafts. A change is cancelled until one minute before its start, the last of the chain first, and never
   edited. Rows are never deleted, by rights and by trigger, for the owner of the table too.
3. Keys `settings.law-rules.view` and `.manage` are protected.
4. While "Second admin required" is on (ADR-0073 decision 10.2), one admin **proposes** and another **approves**: a
   change, a cancellation that takes something away, and the end of a legal hold. The proposal needs no code: it changes
   nothing. The approver sees the same preview, worked out again at that moment, and gives a two-step code for that
   proposal. Everything is checked again then, and the notice counts from the approval. There is one open proposal
   per rule, any admin may withdraw it, and rows are closed once and never changed or deleted. Placing a legal hold and
   a cancellation that takes nothing away stay with one admin, because they only keep or stop.

### 3. Notice
1. A change that takes something away starts at least 72 hours after it is decided, and one that shortens how long
   records are kept 30 days after. A change of how new orders are taxed (`platform-discount-tax`, `commission-tax`) waits 72 hours
   whichever way it goes, because an order placed under a mistake keeps it. The server works this out from the values, never the panel.
2. **Cancelling counts too.** Not letting a longer retention start takes as much away as shortening it: it is possible
   only while the same notice is left before the start. A rule whose cancellation only lets today's answer go on says so
   (`cancelFree`) and is cancelled until the last minute, like those two: stopping a mistake matters most
   there. One admin may do that, also while a second one is required (not when a version cannot be read, point 4), and every
   admin is told.
3. What replaces a version that cannot be read needs the longest notice of its rule.
4. Every admin who may change rules gets a bell notice when one of these is scheduled or cancelled. A rule whose every
   change matters to them says so (`alwaysTold`), like `buying-gate`: also switching it off, or cancelling that.
   A proposal of a second-admin step rings it too, so that somebody approves it.
   Cancelling where a version cannot be read is possible at once, and counts as one of these.

### 4. Reading a rule
1. Modules read `SETTINGS_FACADE.lawRule(context, rule)` before their unit, at the moment the rule is said to apply,
   and keep with the record what was decided. Nothing already decided changes.
2. A damaged row or a failed read is an error, never the Market file's value. A clean-up then deletes nothing, and
   the failure is logged.
3. `settings` does not import the modules that use a rule. What it wants to know of them (how many files a change
   deletes) comes through a port it declares and they bind.
4. The answer is for now. A report of past days asks `lawRuleTimeline` instead: what the rule said since the beginning, the
   oldest first (tax section PR 3.6). Only an admin's request gets it, without the reasons, the names and the changes still to come.

### 5. Retention periods (added with the retention rules, 2026-12-26)
1. How long records are kept is a rule each: `tax-status-evidence`, `seller-applications`, `area-waiting-list`, `email-mark`, `sign-in-records`,
   `unverified-accounts`, `behaviour`, `diet-reports`, and since 2026-12-30 `accounting-packages` (the month end
   packages of accounting 3.2, from the day each was made). The clean-ups ask through a port in `platform/`, because `identity`
   imports no module, and again before every batch.
2. A **legal hold** on one of them stops its clean-up and leaves the rule alone. A clean-up that would take such records
   with it keeps what holds them (an application with GST evidence). Only the statement, file or account
   that is being deleted at that moment still goes. Its end starts 30 days after it is
   decided, like a shorter period. Decisions are rows that are only added; anything unreadable counts as on hold.
3. A hold is about the clean-ups. What a person asks to have erased is erased.
4. Before a shorter period is scheduled, the admin sees how many of the records there now it deletes on its first
   day, or that this is not known.
5. Whether a clean-up may run at all can stay a switch of the Market file, where conditions of the code come first
   (`sellers.applicationRetention.purge`).

### 6. Not here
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
