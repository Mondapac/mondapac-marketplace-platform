# ADR-0077: Commission and Payout Values Are Dated Versions, Owned by `commission-payouts`

**Status:** Accepted, 2026-12-26 (owner decision). The project owner asked for the commission, payout and money
values to be settings of the admin panel, decided the waiting times and the rule per category, and said «ساخت»
(build) on 2026-12-26 (design `design/admin/commission-payouts-settings/commission-payouts-settings-v3-fa.html`,
project files). Reviewed on the pull request that carries this text (reviewers listed there).
**Applies, without a change:** ADR-0002, ADR-0008 (boundaries), ADR-0009, ADR-0025 (units), ADR-0065, ADR-0067, ADR-0073.
**Relates to:** `docs/design/domain/commission-payouts.md` 4.1, `docs/design/data/commission-payouts.md` 3.15.

## Context
- The general commission rate and the lower rate for a seller's exclusive customers are in the Market file. Changing
  one needs a release, starts whenever that release ends, and leaves no record of who decided it and why.
- Four modules read the general rate: this one, `promotions`, `marketing` and `tax`. A value that moves for one of
  them only would show two rates on two pages.
- A change must be announced. The owner decided 30 days for everything that is worse for a seller, and 72 hours for other
  risky changes. So a value needs a start, and the code must know the value of an instant, not "the" value.
- An order keeps the rate it was placed with (COM-04). That does not change.

## Decision

### 1. A value is a chain of versions
1. `commission_payouts.market_commission_versions` holds one row per decision: the setting, its value in typed columns,
   the instant it starts, the version it follows, who decided it and why. A setting is one value or a set of values
   that belong together (the three of the exclusive rule), so half a rule cannot exist.
2. Which version is in force is worked out at an instant: the one with the latest start not after it. It is never
   stored, so no job has to switch anything and nothing can be late.
3. A version follows one that has **started**, and a version has at most one uncancelled follower. A setting has
   therefore at most one change waiting. Two admins who schedule at the same time are decided by a unique index.
4. A version is never changed or deleted. Before its start it can be cancelled, once. A trigger holds this for every
   role, the owner of the table included, against the clock of the database, with one minute to spare. The time of a
   decision must be about now, so the waiting times can be proved from the table.
5. The rate is at most 3000 basis points, in the table too.

### 2. The first value comes from the Market file, without a seed
1. No row means the value of the Market file, as in ADR-0073 1.4.
2. The first change of a setting (PR 2) writes two rows in one unit: the value that held until then, without a start,
   and the new one. The table refuses a change that follows nothing, and at commit a first version that nothing follows:
   alone it would change the value at once, with nobody who decided it. The first value is copied on the server, never taken from the request. From then on the file is **never** read for that
   setting, so a later edit of the file cannot rewrite the past.
3. The other way, a seed at the release, was considered first. It makes the rates depend on a step at the start of a
   process, and between the migration and that step there would be a Market without a rate. This way there is no gap.
4. A failed read or a list without a first version is an error, never a guess and never the file: checkout then opens no
   order. `CommissionSettings` keeps only what is not dated, so posting a paid order never waits for this read.

### 3. Which instant decides
1. The general rate: the instant of the checkout. Rates are read before the goods are reserved, so a rate can end in between.
   The answer therefore carries `validUntil`, the start of the next version; checkout compares it with the instant the
   order is written, gives the goods back and answers "try again". Nothing has been charged at that point.
2. The exclusive rule: the day the customer **joined** the seller. A seller keeps what it was promised for that customer. The
   seller's savings page shows the rule for a customer who joins now.
   The days a seller's money is held: the instant the order was **placed** (PR 3). Payout days, payout time, the smallest
   payout and the approval: the instant of the payout's slot.
3. A seller's own rate: the instant of the checkout too. Its `validUntil` is the start of its own next version (PR 5); while the seller
   has none, also the next start of the general rate.

### 4. Other modules ask, through one narrow facade
1. `COMMISSION_PAYOUTS_GENERAL_RATE_FACADE` answers the general rate in force to an admin's use case of `promotions` or
   `marketing`. Everybody else is refused. It is called before a unit opens.
2. `tax` cannot import this module: ordering imports both. `tax` declares `TAX_USUAL_COMMISSION` and a binding module of
   `commission-payouts` answers it at start, as with the dispute reads. Unbound or unreadable, the field of "Try an amount"
   stays empty.

## Alternatives
- **One settings table for the whole platform.** One page to build, but money rules would leave the module that enforces
  them, and a value would be a text that every reader has to check again.
- **One table for each setting.** Clear columns, but the same chain, trigger and rights would be written five times.
- **A row that is updated, with an audit entry.** Simple to read, but nothing can start later, and a past
  order's rate could not be explained from the table.
- **Keep the old rate for an order that crosses a start.** The buyer never sees an error, but the ledger would hold a rate that
  had already ended. It can happen to an order once at each change, and trying again is enough.

## Consequences
- This PR changes nothing that anybody sees: no row exists and nothing writes one. PR 2 adds the page and the first writer.
- PR 2 is built: `docs/design/domain/commission-payouts.md` 4.14. It decides 366 days as the furthest start and 2 minutes before
  the start as the last moment to cancel, one more than the database asks for.
- `rates` costs one more small read for each checkout. The table grows by a row for each decision.
- PR 3 and PR 4 add their Market settings (payout terms, dispute days) as new values of `setting`. Each new column must be null in
  every other setting, so the value check is written again as a whole. The read then asks for the settings it needs.
- PR 4 is built (4.14): the lead days of a seller's dispute deadline. A dispute keeps the value of the day it was opened on its own row.
  `versions` reads the two rate settings only, so that no other setting can stop a checkout.
- A **seller's** dated values (own terms, own rate) get a table of their own with the same rules, never a `seller_id` here: the first
  version is one per Market, and a foreign key with a null seller would not be checked.
- PR 3 is built (4.17): six payout settings of the Market in `market_commission_versions.number`, and the same six for one seller in
  `seller_setting_versions`, where a version without a number gives the seller the Market's value back. The sellers' own terms of
  before became first versions in the migration. Release: the migration, every API and worker node, and the panel; an admin changes
  payout terms only after that. From the first change on, only roll forward.
- PR 5 is built (4.18 of the domain document): a seller's own rate is one more setting of `seller_setting_versions`. The rates of before became
  first versions in the migration. The Sellers list reads who has one through a facade that is bound at start, because `sellers` cannot
  import this module.
- PR 8 is built (4.21): a difference in points per category, in `category_difference_versions`, a third table with the same rules, because its
  versions belong to a category. A rate is therefore asked per Offer and no longer per seller. The order line and its ledger row keep the points beside the rate.
- **Amendment to decision 1.2, products that move** (owner, 30 Dec 2026; 4.21): what holds is still worked out when it is asked for, with one
  exception. An Offer pays the lower of the points in its categories of now and in those its seller was told of; the latter are stored
  (`offer_categories`) and followed by a job, and a higher commission starts 30 days after the notice. The job compares every Offer with that
  baseline instead of listening to `catalog`: a product move, a tree move, a merge and an import all end in the same comparison, and events would
  still need it as a safety net. Checkout does not wait for the job. Look at this again when a run comes near its ten minutes, or when `catalog`
  becomes a service: then an event starts a check of the Offers it names, and the full comparison runs less often.
- A migration back is refused once a version exists: it would lose the decisions.
- After the first change, the value in the Market file is only history for that Market. The page has to say which of the two holds.
