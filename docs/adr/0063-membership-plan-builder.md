# ADR-0063: Membership Plan Builder: Programs, Plans and Versions as Data

**Status:** Accepted, 2026-12-24 (owner decision). On 23 Dec 2026 the project owner asked for plans
that can be made, changed and extended without coding, approved the membership design v5.2 (plan
builder) and said «ساخت» (build) for its phases 0 and 1. Drafted from that design; reviewed on the
pull request that carries this text.
**Amends:** the registry of seller plans in code of membership M1
([`docs/modules/memberships/notes.md`](../modules/memberships/notes.md)); feature SUB-07
([`docs/features/04-money.md`](../features/04-money.md)).
**Relates to:** ADR-0001 and ADR-0003 (Market scope), ADR-0004 (Prisma, own schema per module),
ADR-0005 (time zones), ADR-0007 (money), ADR-0018 (authorization), ADR-0025 (units), ADR-0057
(texts by language).

## Context
M1 has three seller plans in code (Starter, Pro, Business). An admin can change only what each gives
for two entitlement keys. The buyer club and paid seller plans need levels, ways in, benefits, prices
and limits that the business changes often. A code change for each is slow, and an edit of a plan in
place would change what a member already has, without a record of what it was.

## Decision
1. **A program, its plans and their versions are records** in the `memberships` schema, per Market:
   `programs` (audience `buyer` or `seller`, zone, status `off`, `on` or `retired`), `plans` (stable
   id, key, rank, default), `plan_versions` and `plan_offers`. Names, numbers, conditions, benefits
   and prices are data. A key is an address inside the module. No other module decides by a plan's
   key or name: it reads the entitlement's value.
2. **The library is code.** A condition or a benefit is a *piece*: a key, the shape and bounds of its
   value, the module that owns it, and whether it works today (`available`) or not yet (`planned`).
   Only a new kind of piece needs code. Its first two benefits are the entitlement keys of M1, with
   their parsers unchanged. There is no formula or script language.
3. **A published version never changes.** A plan has at most one draft, saved in place under a
   revision number. Publishing gives it the plan's next number; the highest number is live. Triggers
   refuse any change, removal or truncation of a published version, and any change of its offers, for
   the table owner too. Going back to an older version publishes a copy of it.
4. **Publishing a version and turning a program on are two steps.** A program can be turned on only
   when each of its benefits is `available`, and one the platform pays for also waits for the GST
   ruling. A new program is off. (`publish-conflicts.ts`, build PR 0.4.)
5. **Every publish of a plan holds the plan's row**, then reads the live version and adds the next
   number, so two publishes follow one another; `UNIQUE (market, plan, number)` is the backstop.
6. **Expand, then contract.** `plan_entitlements`, `seller_plans` and `overrides` stay. The worker job
   `memberships.seed-seller-plans` makes the program `seller-plans` and version 1 of the three plans
   for each hosted Market, from the stored rows or the code default; a migration cannot do it, because
   Markets come from configuration. Until it ran, the answers come from the old tables. Today's admin
   page writes the old row and publishes a version in one unit. The job runs again every hour: a
   row written later than the live version by a release that does not know versions (a rolling deploy,
   a rollback) is published, only when its value differs. Dropping `plan_entitlements` is a later
   change (FE-20261224-memberships-drop-m1-plan-tables).
7. **The facade keeps its shape and adds `planRef` (id, key, name).** `plan` stays the code of the
   three old plans; a seller on any other plan reads `starter` there, and gets that plan's own
   values. A benefit the live version does not hold, or holds in a form that no longer parses, is not
   given. No other plan's value stands in for it.
8. **`memberships` imports `sellers` only.** What it needs from ordering or billing arrives through
   events or a port wired outside the module.
9. **Why a member is on a plan is a record too** (build PR 0.2). Each way in is a row with its period;
   the plan is computed from them by one pure evaluator, used for every read and every write. What it
   cannot know is `unknown`, which never gives and never takes a plan. `seller_plans` is written
   together with the seller's way in until the contract step.
10. **Saving a draft asks no two-step code; publishing does** (build PR 0.4). A draft reaches no member
   and needs `memberships.plan.draft`. Publishing, scheduling and turning a program on or off need
   `memberships.plan.manage` and a fresh code spent in the same unit. The approval of a schedule covers
   its automatic return, which brings back a version that was already approved.
11. **Members keep the version they hold** to the end of its period. A change that is worse for them
   starts 30 calendar days ahead at the earliest; the server refuses an earlier start. A change that
   gives more, or changes a price or a rate, takes effect and is then reviewed by a second person in
   System requests, who can take it back.
12. **An optional field of a piece is sent as null, never left out,** so a stored value always says what
   the admin chose. An offer is not limited by the audience of its program: which kinds make sense is
   the admin form's choice, and none can be sold until its billing is built.

## Consequences
- What a member had on any date can be read from the version live on that date.
- Each change on today's page adds a version. Changes are rare (a two-step code each), so history
  stays small.
- After a rolling deploy, a change made through the old release may take up to an hour to be in
  force. The job compares the old row's time with the publish time, so a change made in the seconds
  around a publish by a server whose clock runs behind may be missed; saving it again fixes it.
- A retired plan still answers for the members it has.
- Rolling back the release is safe: the old tables were written all along. Rolling back the migration
  loses programs, drafts and version history, but no seller's entitlements.
- While both sets of tables exist, every new path that publishes a seller plan must also write
  `plan_entitlements`; otherwise a rollback would answer old values.

## Alternatives considered
- **Edit a plan in place, with an audit row.** Simpler, but a member's terms would change silently,
  and paid plans need the terms a member bought.
- **Rules as a formula or script.** More flexible than a library of pieces, but it cannot be checked,
  shown on a phone or explained to a member.
- **Move the data in the migration's SQL.** It would hard-code the Markets, against ADR-0003.
