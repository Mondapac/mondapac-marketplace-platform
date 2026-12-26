# ADR-0078: Dated Limits: One Mechanism, Each Module Its Own Values

**Status:** Accepted, 2026-12-26 (owner decision). The project owner asked for the money limits to be settings of the admin
panel, decided that raising a limit of the staff needs a second admin and starts after 72 hours, and said «ساخت» (build) on
2026-12-26 (design `design/admin/commission-payouts-settings/commission-payouts-settings-v3-fa.html`, project files).
Reviewed on the pull request that carries this text (reviewers listed there).
**Applies, without a change:** ADR-0002, ADR-0008 (boundaries), ADR-0009, ADR-0018, ADR-0025 (units).
**Relates to:** ADR-0077 (commission and payout values, written on its own branch), `docs/modules/wallet/notes.md`.

## Context
- The Market file holds caps and times that protect money: the most credit a customer holds, what an admin gives alone, the
  highest discount, the courier cap. Changing one needs a release and leaves no record of who decided it and why.
- They belong to several modules. Each is one whole number with a unit, so they need less than the commission values of
  ADR-0077, which are sets of columns with a history that orders point to.
- An admin session that is stolen, or one dishonest admin, must not lift a guard quietly.

## Decision
1. **Each module keeps its values** in a table `limit_versions` of its own schema, with its own permission, step-up keys, audit
   names and settings page. There is no table of limits for the whole platform.
2. **The rules are shared code**, `platform/dated-limits`: the chain of versions, bounds, waits, the second admin and the JSON
   of the answers. It knows no module and no Market. The panel draws every such list with `apps/admin/src/limits`.
3. **No row means the Market file.** From the first change of a setting on, its row counts and the file is not read. A row out
   of bounds or a failed read is an error, never a guess.
4. **Hard bounds in code and in a CHECK.** No session can go past them. Moving one takes a migration and a review.
5. **The risky direction waits 72 hours**, the other is at once; each setting names its risky direction. A setting that
   decides when a second admin is needed can itself be raised only with one: the 72 hours then count from the approval, and
   both admins must have held the role for 3 days with two-step on.
6. **One waiting change per setting**, which can be cancelled until a minute before its start. A version is otherwise never
   changed or deleted; a trigger holds that for every role.
7. **A code opens one change.** Its subject is the setting, the amount and the version it follows, or the id of the change to
   approve or cancel. An acting-as session is refused.
8. **Start by the clock, news by a job.** A version is in force from its instant, with no job in the way. A module that has to tell
   the admins about the start marks the row as announced after the fact.

9. **What the table proves on its own.** Each row keeps the amount it replaces. The table checks that amount against the version
   it follows, the direction, the wait, that a needed approval is there and that the two admins differ. It cannot check three
   things, which only the application knows: the replaced amount of the very first change (it comes from the Market file), that
   the two are settled Platform Administrators, and that a two-step code was spent.
10. **Only known settings are read.** A row of a setting that a newer release added does not stop an older node; a damaged row
    of a known setting does.

## Alternatives
- **The live Market settings of `settings`.** They exist, but they have no start, no second admin and no hard bound in the
  database, and `settings` would hold the money rules of other modules.
- **One shared table.** One migration, but every module would read another schema for its own guard.
- **The versions of ADR-0077 for everything.** Its typed columns per setting would make a new migration for each number.

## Consequences
- The bounds are whole numbers of minor units, the same in every Market. They fit AUD; review them before a Market whose
  currency has another scale opens.
- A request that waits for a second admin does not expire: it is approved or cancelled at any time. While a change waits, an
  urgent change of the same setting in the safe direction needs the waiting one to be cancelled first.
- Release: change no limit until every API and worker node runs the version that reads the table, because an older node still
  uses the Market file.
- A new limit is a line in the module's definitions, a line in its CHECK, a name and a help text.
- A change takes effect without a release, and the Market file is only the starting value. The two can differ; the page shows
  which one holds ("Starting value" or a date).
- The two kinds of dated values (this one and ADR-0077) stay separate until a third use shows that they should be one.
