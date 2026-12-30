# ADR-0073: Tax Section: Dated Rates, the Seller's Registration, a Gate per Adviser Topic, Mondapac's Own GST

**Status:** Accepted, 2026-12-25 (owner decision). The project owner said «ساخت» (build) for the tax
section on 2026-12-25 and decided the same day: GST on the commission is added on top of it; a product's
tax comes from its catalogue category; a seller's answer is compared with the ABN register; one admin
confirms sensitive changes with a two-step code and a reason; Mondapac's GST and the sellers' GST are
reported apart. Every rule marked **assumption** waits for the registered tax adviser's written answer.
This is architecture, not tax advice. Reviewed by Ali, Mohammad and Hassan.
**Superseded in part by:** ADR-0076 (2026-12-26; decision 6.2: the invoice limits are a law and tax rule an admin
changes, the Market file holds their starting value; decisions 3.4 and 3.8: so is the switch of the buying gate, see the
addendum of 27 December 2026).
**Amends:** ADR-0007 decisions 5, 6 and 7; ADR-0022 decision 6; ADR-0039 decisions 2, 3, 4 and 6; ADR-0067
decision 7; ADR-0071 decision 4 (a difference holds the approval; a later change needs the register or an admin).
**Amended:** 2026-12-26, on the lawyer's answer that the project owner confirmed as final (question 26: "We only
show a warning, and sales stay open."): decision 3.8 is new, and a later difference with the register only warns
unless the Market says otherwise (decisions 3.1 and 3.6). Reviewed by Hassan, Mohammad and Reza.
**Amended:** 2026-12-27, on the project owner's order that legal locks are opened in the panel too: decision 4.6 is
new, and decision 4.5 counts the tax adviser's topics alone.
**Answers without amending:** ADR-0026 decisions 6 and 9 (decision 6 below).
**Changes:** `docs/design/domain/tax.md` 2.3, 3.1, 4.1 to 4.5, 4.7, 4.9 to 4.11, 5 to 8,
10, 13.1, 14 and 15.4.
**Relates to:** ADR-0002, ADR-0004, ADR-0005 decision 3, ADR-0009, ADR-0018, ADR-0031, ADR-0042.

## Context
- An admin can edit the rate in force, and the next checkout pays it. A rate has no start date.
- Checkout never asks whether the seller is registered: goods of an unregistered seller carry GST, and the
  commission base is too low. The design read "no answer" as "not registered", which is a guess.
- One flag, `promotions.gstRulingConfirmed`, stands for every question to the adviser. One answer would open
  discounts, points, cashback and rewards together.
- Nobody owns Mondapac's own GST status. The design put it in Market configuration, so recording it needs
  a release.
- The may-sell answer is read by the buyer's side, but also by payouts and by a seller's own product pages.

## Decision

### 1. A rate is a dated version, owned by `tax`
1. A **rate version** holds a rate for every tax category of the Market, one for delivery booked by Mondapac
   (decision 5), one for Mondapac's commission (decision 7) and one for a line in no category. It is a draft,
   then scheduled. A draft can be edited or discarded. From scheduling on, nothing in it changes and nobody
   can delete it. The database enforces this with rights and a trigger: a scheduled version accepts only its
   cancellation, before its start.
2. The version **in force** at an instant is the uncancelled scheduled one with the latest start not after
   that instant. "In force" and "ended" are worked out, never stored, so no job switches a rate. Two
   uncancelled versions of a Market never share a start. All writes of a Market take one lock row.
3. A start is midnight in the Market's zone, never in the past. "Now" corrects a mistake and needs a
   reason. A version that has not started can be cancelled; one that has is only followed by another.
4. The **built-in rates** stay in Market configuration, one per tax category; start-up fails when a
   category has none. They apply until the first version starts and never come back after it. A category
   that is added to the Market later takes its built-in rate until a version names it, never the rate of
   "no category" (one exception: point 5). Delivery, the commission and a line in no category use the
   Market's default rate until then.
5. The strategy that is active when this ships becomes a version **under its own id**, its rates
   unchanged and its start recorded as unknown. Orders keep their `tax_strategy_id`, which now names a
   version. What it does not name (a category, delivery, the commission) is filled with the rate it gives
   today: its own default or flat rate. Every other stored strategy is kept, read-only, as `retired`: never
   in force and never deleted, because an order may name it.
   *Exception to point 4 (Ali, 2026-12-25):* while this version is in force, a category it does not name takes
   its own default or flat rate, also a category added to the Market later. So a new version must have
   **started** before a tax category is added to the Market file. From that start on, point 4 holds in full.
6. `tax` reads its own clock once per call. No caller passes an instant.

### 2. The seller's registration
1. **`tax` asks `sellers` itself**, for up to 100 sellers in one call: registered, not registered, or no
   period, with the opaque period id. No number, name or date. The contract is a restricted file that only
   `tax` imports. A caller passes the seller id of each line and never says or judges who is registered.
2. **No period means unknown, not unregistered.**

   | Registration | Tax of the seller's own supplies | Frozen on the order |
   |---|---|---|
   | registered | the category's rate | `true` and the period id |
   | not registered | 0 (**assumption**) | `false` and the period id |
   | no period | as if registered, which is today's behaviour | null and null |

   Null also marks every order placed before this. It is shown as unknown; nothing is backfilled.
   The unknown row is a bridge: decision 3 closes such a seller before real sales.
3. A failed read is `tax.seller-registration-unavailable` for the whole call: checkout refuses, a preview
   shows no figure.
4. **One snapshot per checkout.** Checkout asks twice, before and after the discounts. The version,
   the registration and period of each seller, Mondapac's status and period (decision 6), and every rate
   must be equal in both answers, or the checkout refuses and the buyer tries again.
5. Previews (cart, delivery prices, a seller's own estimate, a campaign) follow the same rule. A preview
   for a seller takes the seller from the session; a buyer's preview takes it from the stored Offer. No request
   names a seller, except an admin's with the permission, inside the same Market.
6. **A period has money effect; a claim has none.** After approval, a change reported by the seller becomes
   a period only when the register agrees or an admin confirms it with evidence. The first period is
   the one that the approval writes (ADR-0071 decision 4) or, for a seller approved without an answer, the one
   an admin records with evidence, a reason and a code. That one starts when it is recorded, or on an
   evidenced earlier date under the rules of point 7.
7. A period that has started can be **corrected** by an admin: evidence, reason, code, and the number of
   orders in the changed time is shown. The old row is kept and marked as replaced, never deleted. Placed
   orders do not change.
8. Units of work do not nest. `tax` calls `sellers` outside any unit, and `sellers` calls the topic port
   (decision 3.5) outside any unit. One reading of the clock serves the version and the registration. The two
   reads are not one database snapshot; point 4 is the protection.

### 3. A seller without a settled answer cannot sell
1. `sellers` adds GST conditions to `sellingEligibility`. An answer is **settled** when the
   register gave the same answer or an admin confirmed it with evidence. "Not checked" and a register
   answer that hides the GST status are never settled. The answer is no when:
   - the seller has no period at this instant;
   - the period was never settled;
   - the seller is not registered and the topic "unregistered sellers" (decision 4) is not open.

   A settlement holds for one period and one business identifier; a changed identifier is unsettled. The
   first check that differs stores a deadline (14 days at first, a setting; a changed setting does not move a
   stored deadline), which only point 8 reads. Later checks that differ, fail or answer "not checked"
   neither move nor clear it; only a match or an admin's confirmation does.
2. **Closed for buying is not closed for business.** The answer gets a second field, `approved`: today's
   answer without the GST conditions (identifier, zone and claim conflicts still count; it is not
   `identity`'s status `approved`). `eligible` includes them and stays the field to read, so a reader that
   forgets the difference closes too much, never too little. Only readers on a checked-in list use
   `approved`: payouts of orders already placed, the seller's own product pages, and the review of products
   and Offers. Payouts have their own gate (6.3).
3. At sign-up a difference holds the approval until the reviewer confirms the answer with evidence or asks
   for changes. A register that did not answer does not hold it, but leaves the shop closed for buying.
   The reviewer's confirmation needs the same protected key and code as decision 10.
4. A Market switch in configuration starts the enforcement: missing means on, AU starts with an explicit
   off, and an admin settles the missing and the unsettled answers first. Real payments: decision 4.5.
5. `sellers` must not import `tax` (`tax` imports `sellers`). `sellers` declares a port for the topic and
   `tax` implements it. Until then it is a fail-closed placeholder (ADR-0031) that answers "not open".
   A binding module of its own, not exported by `sellers`, binds it at start, as `seller-health.module.ts`
   does; unbound means not open.
6. A rule of the Market or a topic changes, or a deadline that closes passes, without any write on the seller. The product list
   may be late, checkout never is: cart and checkout ask live. A job tells `search` which sellers changed.
7. The seller sees why and what to do; a buyer never learns the reason.
8. **What a later difference does is a value of the Market: `warn` or `close`.** It starts, and stands when left
   out, at `warn`, the lawyer's answer. Then a check that differs after the answer was settled never stops
   buying, before or after its deadline: the seller sees a warning in its panel until a match or an admin's
   confirmation settles it, the text changes after the deadline, and the admin's page says that the difference
   does not stop buyers. With `close` the seller closes at the deadline while the switch of point 4 is on, and
   both texts say so before. A Market that changes from `warn` to `close` while the switch is on closes at once
   every seller whose deadline has passed, so its sellers are told first, and its Seller terms, which promise that sales stay open,
   change first. The value is read in one place, a port of `sellers`, and both panels follow the
   answer, so an admin setting can replace it without other code (owner, 26 Dec 2026: tax and legal numbers
   and rules become settings). The warning does not wait for the switch; while that is off, a seller whose
   answer was never settled gets it too. A seller that point 1 closes sees that reason and what to send
   instead of the warning. The lawyer was not asked about a seller whose answer was **never** settled: that
   seller stays closed under point 1, also when the register differs, because a difference must not open a
   shop that "not checked" keeps closed. The hold of an approval (point 3), payouts and the admins' tasks do
   not change.

### 4. A gate per adviser topic
1. `tax` holds one record per **topic**, a closed list in code: `own-registration`,
   `unregistered-sellers`, `tax-invoice`, `adjustment-document`, `commission`, `delivery`,
   `platform-discounts`, `gifts-and-credit`, `costs`, `accounting-method`, and since ADR-0081
   `seller-points`, which is not among "every topic" in point 5.
2. An answer names the adviser, their registration number, the date and the letter, and says whether the
   platform's behaviour is **confirmed** or **must change**. Only `confirmed` opens a topic: a written "no"
   is an answer too. Answers are insert-only. Withdrawing or replacing one closes the topic until a new
   answer confirms it.
3. Readers ask one question, "is this topic open in this Market?". No row or a failed read means no. A
   topic closes for **new** orders, grants and publications; what an order already holds is finished.
4. Every topic starts closed. A reader moves from `gstRulingConfirmed` to its topic in one step, and
   until all have moved it needs **both** the old flag and the topic. The flag then goes in its own PR.
   Nobody turns on `gstRulingConfirmed` or `tax.invoice.enabled` to get there; the invoice switch stays a
   second lock behind its topic.

   | Reader of `gstRulingConfirmed` today | Topic |
   |---|---|
   | `promotions`: discounts, coupons and free delivery that Mondapac pays | `platform-discounts` |
   | `promotions`: cashback, gift coupons, referral rewards; `loyalty` | `gifts-and-credit` |
   | `commission-payouts` and `marketing`: commission rewards | `commission` |
   | `memberships`: buyer plans | both `platform-discounts` and `gifts-and-credit` |

   A reader with more than one subject needs all its topics.
5. **Real payments** open only when every topic of the tax adviser is open (tax design 13.1) and the switch of 3.4 is on.
   Checkout accepts only test keys today. The PR that changes this keeps a lock in its place: start-up refuses
   a live key while the switch is off in a hosted Market, and with real payments checkout refuses when a
   seller's registration or Mondapac's status is unknown or cannot be read, or when a topic that decides the
   tax of that sale is closed (`own-registration`, `delivery`, `accounting-method`, `commission` while
   Mondapac is registered, and `unregistered-sellers` for such a seller). The same PR adds a recorded opening
   per Market, written under decision 10 and accepted only while every topic is open and the switch of 3.4 is
   on. Without it, or if it cannot be read, checkout refuses real payments. A topic that closes later does not
   withdraw it; the checks above then apply. Test mode comes only from the server's validated payment key,
   never from a request; what is not proven to be test is real.
6. **The lawyer's topics** stand beside the tax adviser's, with the same record, reason, two-step code and rule
   about a second admin: `guest-sign-up-forms`, `push-marketing` and `google-one-tap`. Each replaces a switch
   of the Market file, which is gone, so no release is needed to open or close one. Other modules ask through a
   platform port (`LEGAL_TOPIC_GATE`), not the contract of 4.3, because `tax` imports `identity`. No answer or a
   failed read is closed, for jobs too. An answer is the lawyer's word, not a technical check: what must be ready before
   it (bot protection, keys, a trial) is named on the page. A feature an admin already switches in the panel
   (seller sign-up, the food barcode source) gets no second lock here. `google-one-tap` has no switch of its
   own: opening it starts the feature where Google sign-in is on. It is **on hold** in code at first: since Connections an admin
   can save another Google client, and until that client is pinned a credential collected on another website could sign in here. So is `push-marketing`, until the
   consent records which limits the buyer saw. The three flags were off in every Market, so
   they go in the same change as their readers move, unlike 4.4.

### 5. Who supplies the delivery (assumption)
1. Delivery **booked by Mondapac** is Mondapac's supply. Its GST follows Mondapac's status, never the
   seller's, and it is never listed as the seller's GST.
2. A delivery fee that is the **seller's own** money follows the seller, like the goods. No such fee exists
   in checkout today.
3. The caller says for each delivery charge who supplies it. `tax` does not infer it.
4. Mondapac registered: the version's delivery rate. Not registered: 0. Unknown: the version's delivery
   rate too, which is today's behaviour, only while payments are in test mode; with real payments checkout
   refuses. The topic `delivery` does not change this calculation: while it is closed there are no real payments.

### 6. Mondapac's own GST status
1. **`tax` owns it**, as dated periods: registered or not registered; no period is **unknown**. An admin
   records it with a code and a reason, and corrects it as in decision 2.7. `MarketConfig.legalEntity` never
   holds it. The company's name and ABN stay in Business details.
2. ADR-0026 stands. By its decision 6 rates, statuses and adviser answers are dated records of their module,
   so they are **never settings**: not in the settings store, no default, no seeding (its decision 9). Only
   these are settings (ADR-0042): the seller's warning threshold and percentage, the report period, the days
   to settle a difference, and "second admin required". The days have a hard maximum in code and a safe value
   of 0, and need a protected key, a code and a reason. The invoice limits, and the limit used for Mondapac's
   own income, stay in Market configuration.
3. While the status is unknown, no real payout is sent. Test payouts go on.
4. The order freezes Mondapac's status and period beside the seller's, null when unknown, and the
   commission's tax rate under decision 7.3.

### 7. GST on the commission
1. Added **on top**: $100.00 of sales without GST gives $15.00 commission and $1.50 GST, so $16.50 is taken.
   It depends on Mondapac's status only and is charged to unregistered sellers too (**assumption**).
2. Two ledger kinds, `commission-tax` (debit) and `refund-commission-tax` (credit), one row per commission
   row, with the rate and base. The base is the commission really taken, after rewards (ADR-0067). Each row
   is rounded half up (**assumption**).
3. **Status and rate are frozen when the order is placed**, not read at the invoice or the payout. The rate is
   the version's rate for the commission. `ordering` freezes it only when, at placement, Mondapac is registered
   and the topics `own-registration` and `commission` are both open; otherwise it is null. The ledger reads only
   the frozen values, never today's topic, status or rate. An order without a frozen rate gets no row, then or
   later, also when a topic opens later. A refund reverses cumulatively from the stored row.
4. It is not Mondapac's income: Net revenue never counts it.
5. So nothing writes it before both topics are open and Mondapac is registered. It has no switch of its own.

### 8. The category rule belongs to `catalog`
1. `catalog` keeps one rule per category: a tax category of the Market, or "seller must choose". The nearest
   ancestor with a rule wins, starting from the product's primary category; no rule means "seller must
   choose". It has a version, a history that is only added to, and a reason.
2. The rule is only the **starting value** of a new product. The product's published revision still holds the
   tax category, and only that reaches `tax`. A changed rule or a moved category never changes a product.
3. `tax` knows rates per category code and never reads `catalog`. `catalog` knows codes and never a rate.

### 9. Reports
1. A seller's row uses the seller's own zone at the time of the fact, kept with the fact; Mondapac's rows
   use the Market's zone. A sale counts on its paid day and a refund on its own day (**assumption**).
2. Sellers' GST and Mondapac's GST are never added together. Unknown is counted and shown apart, never
   as 0. No period is ever closed: a refund falls into its own period.

### 10. Sensitive changes
1. One admin, a protected permission, a reason, and a two-step code bound to `<record id>:<version>`, spent
   inside the unit. This covers: scheduling, cancelling or starting a rate version; recording, correcting or
   confirming a seller's registration; Mondapac's status; an adviser answer and its withdrawal; the category
   rule and a move that changes an inherited one; a bulk product correction (bound to the stored batch and its
   digest); the invoice switch once it is in the panel; the opening of real payments (4.5); the days to
   settle; and "second admin required", in both directions. Each action accepts only an admin's session, is
   locked and bound to its subject, and is refused in an acting-as session. New values are stored as a draft
   first, so the code covers exactly what the admin saw; where no record exists yet, the subject is that draft
   or a stored parent with a version. Every write raises the version.
2. "Second admin required" is one setting, off at first. If it cannot be read it counts as on. While
   it is on, the proposer cannot approve, and an action with no proposal step is refused. Two actions that only
   keep or close things stay with one admin: withdrawing an adviser answer, and cancelling a version that has
   not started. Turning the switch on needs at least two admins who hold the key, so it does not start
   locked; if one holder remains, sensitive changes wait until a second admin gets the key;
   turning it off needs the second admin too, or one admin could remove the control alone.
3. The audit row has the values before and after, ids and versions, that a reason was given, and the session
   and time of the code. Never an ABN, a turnover, an adviser's name or the text of a reason. The same
   holds for logs, events, metrics, error details and code subjects.
4. Evidence and adviser letters are files in private storage: PDF or image, a size limit, a malware scan that
   fails closed, a protected and audited download, and a retention period. Never public, never sent to AI.
5. Answers and periods are never updated except to mark them ended, withdrawn or replaced; the database
   enforces it.

### 11. Ledger readers before the adviser answers
Ruling of Ali (cto), 2026-12-25: **yes, PR 3.3 may be built and merged before the tax adviser answers.**
1. It only teaches readers two kinds that nothing writes, so it charges nobody and changes no figure. For
   these readers only, this replaces "before any code" in the tax design, 13.1. Going early is safer: today
   the ledger's sums skip a kind they do not know, so a payout would be too high; the ledger list would show
   `commission-tax` as a credit; and the seller's share in a dispute would ignore it.
2. **Conditions.** No use case, job, facade, script or setting can write either kind, and a test proves it.
   Totals, payouts, statements and reports of existing data stay the same. Tests on both Market fixtures insert
   the rows directly and check the balance, net per seller order, payout, dispute cap, lists, exports, reporting
   and both panels. The CHECKs on kind, source, line, zero amount, rate and base change together in
   `commission_payouts` and `reporting`, NOT VALID first and validated in a second migration. The tax rate gets
   its own limit, not the commission's 3000 basis points. Hassan and Mojtaba review it.
3. If the adviser wants another method, the readers and CHECKs change in a new PR before the first row.
4. **3.4 stays blocked** until the topics `own-registration` and `commission` are confirmed, Mondapac's status is
   recorded, and 3.3 runs on every API and worker node and in both panels. **3.5 stays blocked** until 3.1 and
   3.4 are in, so it also waits for the topic `tax-invoice`.
5. Merging 3.3 opens no topic and is no evidence that the method is right.

## Consequences

### Every reader, by contract
| What changes | Readers that must follow |
|---|---|
| `calculateTax` (seller per line, supplier per delivery charge, new answer fields) | `ordering`: `checkout-pricing.ts` (two calls), `delivery-quotes-flow.ts` |
| `categoryRates` (seller added) | `pricing` `facade-own-commission.ts`; `promotions` `facade-seller-campaign-reads.ts` |
| `includedTax` (seller per line) | `cart` `facade-cart-tax.ts` |
| Provisional tax rate | `commission-payouts` `ledger-flow.ts`, `reward-flow.ts`: only for lines without a frozen rate. `promotions` `config-promotions-policy.ts` (draft preview): an estimate at the standard rate for no particular seller, and labelled as one |
| `reverseRefundTax` | none: frozen values only (`refund-flow.ts`, `part-cancel-flow.ts`) |
| Frozen registration on `seller_orders` | order views and documents, `reporting` facts (a missing tax is stored as 0 there today) |
| `sellingEligibility.eligible` | `cart`, `search`, `storefront`, the public store pages of `sellers`, `pricing` reference prices, `marketing` referral |
| `sellingEligibility.approved` | `commission-payouts` payouts; `catalog` seller pages, imports and reviews |
| Topics | `promotions`, `loyalty`, `memberships`, `marketing`, `commission-payouts`, `sellers` (by its port), `ordering` documents |
| Mondapac's status | `ordering` (delivery, freeze), `commission-payouts` (payouts, ledger), `reporting` |
| The two ledger kinds | `commission-payouts`: kinds, credit and debit sets, totals and balance, net per seller order, the seller's share and cap in a dispute, lists, statements, exports; its reporting facade; `reporting` ledger facts, the seller's net earnings (`sellerNetEarningsOf`) and Net revenue; the kind filter of the admin's server; CHECKs in both schemas; both panels. `commission-tax` lowers the seller's share in a dispute, `refund-commission-tax` raises it. Readiness compares `LEDGER_REPORT_KINDS`, so a kind is not just added there |

- `TaxFacade` stays closed to every module but `ordering`, `pricing` and `promotions`; `cart` keeps its own
  facade. Topics and Mondapac's status get a facade of their own that answers a yes or no, or a status, and
  no amount. `commissionTax` and `reverseCommissionTax` get a system-only facade that only
  `commission-payouts` imports (3.4; **replaced** by point 4 of the note of 27 December 2026 on PR 3.4). The PR that next changes `TaxFacade` adds the missing `pnpm boundaries` rule.
- `tax` imports only `sellers`, `settings`, `identity` and `lists`. None of these, nor `languages`
  and `system-requests` which they reach, may import `tax`.

### Release order
1. **Registration (0.4).** Nullable columns, then API and worker. An old node writes null, which is
   "unknown", so a mixed release is safe.
2. **Rate versions (0.3).** The new API and page go out together. No version is scheduled before every node
   is new, because an old node reads only "active"; the migration keeps `active` true on the version taken over.
   From the migration until every node is new, nobody creates, edits, activates or deletes a strategy, and the
   version taken over is compared with the active strategy before the first one is scheduled. The old edit and
   delete rights go in a later migration. After the first new version starts, nobody goes back to before 0.3.
3. **The gate (0.6).** Code with the switch off; count and settle the missing and the unsettled
   answers; then on.
4. **Topics (1.7).** All closed, so an old node that reads the old flag gives the same no.
5. **Mondapac's status (1.8).** Unknown behaves as today. It is recorded only when every node is new.
6. **GST on the commission (3.3, then 3.4).** Today's balance skips a kind it does not know and would pay
   the seller too much. Every API and worker node and both panels read the two kinds before anything writes
   one. After the first row nobody goes back to a version before 3.3.
   `ordering` freezes a commission tax rate only from 3.4 on, and only after every node that posts ledger rows
   writes `commission-tax`; else an order would hold a rate and never get its row.
7. Loaders (`scripts/ops-data`, `scripts/demo-seed`) still build a shop that can sell after each step.

### Costs
- `tax` now has tables, history and files, and asks another module on every checkout.
- With `warn`, orders can follow a wrong GST status without a time limit: after the deadline only the warning, the admin's page and
  the count of differences are left (decision 3.8).
- A shop can be approved and closed for buying at the same time; both panels must say so.
- GST on the commission cannot be taken later for orders placed before it was on. If Mondapac registers
  before launch, 3.3 to 3.5 come before launch.

## Alternatives considered
- **Edit the rate in place, with better audit:** two orders under one strategy id would carry different rates.
- **Rates only as code** (the first tax design): a rate change needs a release; the owner rejected it
  in ADR-0039.
- **No answer means not registered:** a registered seller could sell without GST that may be due
  (**assumption**).
- **Refuse the calculation when there is no answer:** every pilot shop closes on the day it ships.
- **The caller passes the registration:** five callers, each able to be wrong, one of them near a request.
- **A separate gate beside may-sell:** every buyer-side reader must remember a second question; one that
  forgets sells.
- **Put GST into may-sell without a second field:** an open question about GST would stop money the seller
  has already earned, and the seller could not edit a product.
- **One ruling flag:** the answer to one question opens the others.
- **Mondapac's status as a setting:** a default or a seeded value would be a guess about tax.
- **Net the commission's GST out of the 15 %:** decided by the owner: it is added on top.

## Note of 27 December 2026 (PR 1.7, owner decisions)
This changes decision 4 and point 4 of the roll-out; nothing else.
1. The old flag `promotions.gstRulingConfirmed` goes in PR 1.7 itself, not in a PR of its own: every reader moved
   to its topic in that PR, and the recorded answer is the only lock. The owner wants legal and tax locks
   opened in the panel by a Platform Administrator with a two-step code, never by a release. Nothing opens by
   the removal: the flag was off in Australia and every topic starts closed.
2. The letter is optional. An answer without one still names the adviser, the registration number and the date.
3. A topic can be **on hold** in code: part of what it opens is not settled yet, so it stays closed although its
   answer is confirmed. This is a safety lock of a known gap, not a second approval. First it was
   `platform-discounts`, which also opened free delivery that Mondapac pays; since the split (below) it is
   `platform-free-delivery` alone. The PR that lifts the hold makes sure of an answer to it, or splits the topic. Then
   a confirmed answer recorded meanwhile opens the topic;
   the dialog says so before the two-step code, so the admin's own act still opens it.
4. ADR-0067 decision 7 names the old flag; it now means the topic `commission` alone.
5. **Free delivery is a topic of its own, `platform-free-delivery`.** The adviser answered how GST counts on a
   discount that Mondapac pays and did not answer the same for a delivery (addendum of 2026-12-26, point 6).
   `platform-discounts` keeps discounts and coupons and comes off hold, so a confirmed answer opens it. The new topic
   is on hold and has no answer. The split writes no answer; it opens
   discounts only where a confirmed answer on `platform-discounts` was already recorded during the hold. Readers of `platform-free-delivery`: the Market's free delivery
   over an amount, free-delivery promotions, a coupon for a free delivery (points), and the buyer plans of
   `memberships`, whose benefits can hold one.

## Addendum, 2026-12-26: a discount Mondapac pays does not lower the seller's taxable amount

The tax adviser answered questions 16 and 27; the owner confirmed the answers as final on 2026-12-26.

1. **The rule.** The taxable amount of a goods line is its price less **the seller's own share** of the
   discount. The share that Mondapac pays does not lower it: the seller is paid that share. An item of $33.00
   with $8.00 off, paid by Mondapac: the buyer pays $25.00 and the GST is $3.00, not $2.27.
2. **It also holds** for points turned into a coupon that Mondapac pays for, and for Mondapac's part of a discount shared with
   the seller. A discount the seller pays lowers the taxable amount, as before.
3. **Where prices exclude tax**, the tax added on top is worked out on the same amount.
4. **A setting, not a constant** (owner, 2026-12-26: a change of the law must need no code). Each Market has a rule:
   `does-not-reduce` (this answer, the first value) or `reduces`. `ordering` holds both calculations
   (`taxableLineAmount`, `domain/discounts.ts`) and asks a port for the rule in force, only when an order has such a
   discount. No answer is no order. `tax` still computes on the amount it is given.
   The rule is `platform-discount-tax` of the law and tax rules (ADR-0076): an admin changes it under Settings >
   Rules with a reason, a start and a two-step code, 72 hours ahead, whichever way it goes. It starts from
   `tax.platformDiscountEffect` of the Market file. The topic `platform-discounts` stays the lock.
   The seller's pay and Mondapac's commission do not depend on the rule.
5. **Placed orders keep their frozen tax and the rule it was worked out under** (`orders.platform_discount_tax`); nothing is
   recomputed, and a change of the rule counts for new orders only. No real order has a discount on goods
   that Mondapac paid, because the lock was never open.
6. **Not answered, so not changed:**
   - free delivery that Mondapac pays (GST $0.00 or $0.90 on a $9.90 delivery): a delivery is still taxed on what the buyer pays;
   - the effect of cashback on the sale at the moment it is given;
   - the effect on the sale of extra points that a seller pays Mondapac for;
   - how a tax invoice shows a GST above one eleventh of the amount paid. PR 3.1 settles it with the adviser. Checkout
     and the order page say "GST $3.00" on $25.00 of goods; a buyer can tell from it that Mondapac paid the discount. That is accepted.
7. **This answer alone opens nothing.** An admin records it for `platform-discounts`. Free delivery has its own
   topic, on hold (note of 27 December 2026, point 5); `gifts-and-credit` covers cashback, so it is recorded as
   confirmed only once that is answered.
8. **A side effect.** Cashback and referral rewards count the goods without their frozen tax. For the example that base
   is now $30.00, the price without GST, and no longer $30.73. How cashback works is not changed.

## Note of 27 December 2026 (PR 1.8, Mondapac's own GST status)
1. **Decision 5.4 changes for "not registered".** The adviser answered that the GST on delivery is not zero while
   Mondapac is unregistered (question 26), without a method. So the version's delivery rate applies in all three
   states, as before this PR, until the method is known. This is settled before real payments start.
2. **Decision 6.4 is built on the order.** One checkout freezes one status, one period and one version on
   `ordering.orders`; all three are null when unknown. The commission's rate (7.3) is added by PR 3.4.
3. **A correction asks for a reason and a two-step code, not for an evidence file.** Decision 2.7, which decision 6.1
   names, asks for evidence as it does for a seller. This is the author's decision, not put to the owner: Mondapac holds its own registration record, and the owner made the
   adviser's letter optional for the same page. A file can be added later without changing a recorded period.
4. A wrong status between two others can be corrected, not removed (FE-20261227-tax-own-registration-remove-middle).

## Note of 27 December 2026 (PR 3.1, invoices)
Built from the adviser's final answers 6, 7, 9 to 13, 14 to 16, 18 and 21. Nothing is switched on.
1. **One invoice per paid seller order**, issued by the platform in the seller's name by a job, about a minute after the payment.
   The payment never waits for it. An order that is paid while the Market's switch is off gets none later: nothing is backfilled.
   While only the adviser's topic is closed the orders wait and get theirs once it opens, so closing it loses no invoice (4.3).
   A seller order that is cancelled before its invoice was issued gets none, and takes no number.
2. **What it holds.** The seller's goods only. The delivery is the platform's own supply (decision 5) and stands in a note. A
   document for the platform's own delivery is not built (FE-20261227-own-delivery-invoice).
3. **The kind follows the status frozen on the order:** registered is "Tax invoice"; not registered is "Invoice", without tax;
   unknown is no invoice. A registered seller without its tax number gets none until it has one.
4. **Numbers.** One series per seller, `INV-000001`. The adviser did not say whether a gap is a problem, so the database allows
   none: a number is taken in the unit that writes its invoice, and a trigger refuses a commit with a number that has no invoice.
5. **The buyer is named** when what the whole order was sold for reaches `buyerDetailsMinor` of the rule `invoice-limits` in force at the
   issue. Under `does-not-reduce` a discount that the platform paid counts as part of it, as it does in the invoice's total. The
   name is the account's, else the one given for the delivery. No rule in force is no invoice, never a default.
6. **Small sales.** The adviser did not say whether an invoice below `requiredMinor` ($82.50) is a problem. Every sale gets one:
   a buyer may ask for it at any amount, and a series with holes for small sales could not be told from one with lost numbers.
7. **A discount that the platform pays** stands under the total: $33.00 with GST $3.00, paid by Mondapac −$8.00, you paid $25.00. Under
   the rule `reduces` it is an ordinary discount on the line. Both follow the rule frozen on the order.
8. **An invoice is never changed or removed**, not by a refund either (PR 3.2 adds the adjustment note). The names are sealed under a
   key of the invoice itself, so erasing an account does not break the seller's tax record. The product names and, when needed, the
   buyer's name are read right after the payment and sealed in the task under the same key: a product renamed or an account
   erased before the issue changes nothing. They leave the task when it is closed. Below the
   limit no name is kept; if the limit is lowered while an order waits and the account is erased meanwhile, its invoice needs a hand. Destroying that key at the end of
   the seven years is not built (FE-20261227-invoice-names-retention).
9. **A shop never sees the buyer's name** on its copy; an admin sees it only with the key for customers, also after the account was erased.
   The seller's legal name and number, on an invoice and on its notes, show to an admin only with `sellers.business-details.view`, and each
   such read is in the audit log (added 30 December 2026).

## Note of 27 December 2026 (PR 3.2, adjustment and refund notes)
Built from the adviser's final answers 13, 14, 16 and 21. Nothing is switched on.
1. **One note per succeeded refund of goods of an invoiced seller order**, issued by a job about a minute after the refund, or right
   after the invoice when the refund was quicker. No refund waits for it. A sale that was cancelled before its invoice gets
   neither. Small refunds get one too (answer 13).
2. **The kind follows the invoice**, not the seller's status today: "Adjustment note" to a tax invoice, "Refund note" without tax to a
   plain one.
3. **Two locks:** the Market's switch and the topic `adjustment-document`. While either is closed the refunds of invoiced orders wait
   and lose nothing. A refund is planned without asking the switch: whoever has an invoice is owed its note.
   While the switch is on, the job also finds refunds requested in the last 14 days whose event was lost.
4. **Numbers.** A second series per seller, `ADJ-000001`, without a gap, by the same triggers as the invoices.
5. **What it holds** (the adviser left the content open, so this is our cautious choice): the title, its number and day, the number and
   day of its invoice, the same seller and buyer, the items and units with the tax that goes back, the sum and the tax in it, and one fixed
   sentence of why. The reason that an admin or a seller chose for the refund is not on it: it can say something about the buyer.
6. **The amounts are those of the refund**, as they were frozen with it; nothing is calculated again. Under `does-not-reduce` the part that
   the platform had paid for the buyer comes back with the units, so the seller's sale falls by the whole price: an item of $33.00 of which the
   platform paid $8.00 gives a note of $33.00 with GST $3.00, and "Refunded to the buyer" $25.00. A refund that does not fit
   its invoice gets no note and is reported, never a guess.
7. **The delivery** that the same refund gave back is mentioned and not in the sums (decision 5). A refund of the delivery alone gets no note:
   the document belongs to FE-20261227-own-delivery-invoice.
8. **Open, chosen carefully, to be confirmed by the adviser before the switch:** the deadline (ours is about a minute); and a
   refund whose cost the platform bears. The adviser said "every refund", so it gets a note as well, although the seller keeps its
   payout (FE-20261227-note-of-platform-borne-refund).

## Note of 27 December 2026 (PR 3.4, GST on the commission)
The adviser confirmed decision 7 (questions 3 to 6), so its two assumptions are now answers: on top of the
commission, for unregistered sellers too, each entry rounded half up by itself, on the lower commission of a rewarded seller.

1. **How it is worked out is a rule, not code.** `commission-tax` of the law and tax rules (ADR-0076): `on-top`, the
   adviser's answer and the starting value, or `included`, where the seller pays no more and the commission row
   holds what is left without the tax. A change waits 72 hours, whichever way it goes.
2. **An order freezes the rate and the method** (`orders.commission_tax_rate_bps`, `commission_tax_method`) under
   decision 7.3. A CHECK takes them only together, and only on an order that froze Mondapac as registered. A fact that
   cannot be read refuses the order (`tax.unavailable`); it is never "no tax".
3. **The tax row is written in the posting of its commission,** also when it rounds to 0, so "has a commission and no tax
   row" always means "had no frozen terms". A refund returns it cumulatively from the stored row, like the commission itself.
4. **No facade that computes** (the build brief had `commissionTax` and `reverseCommissionTax`). The arithmetic is one pure function
   of `tax`, in a contract that only `commission-payouts` may import (a dependency rule holds this). The ledger needs no
   call that can fail in the middle of a posting, and the reversal is the one it already uses for a commission. What applies now
   (`termsInForce`) is a read of its own and not system-only: the preview of a signed-in seller reaches it. What `on-top` and
   `included` mean, rounding too, never changes, because orders froze them: another method gets another name.
5. **Previews** ("You receive", sample sales) show what an order placed now would freeze, and no amount when it cannot be read.
6. **Accepted:** with `included`, the cap that keeps a discount Mondapac pays under its commission still counts the commission with its
   tax inside, so it is a little high. It matters only if the rule is ever changed to `included`.
7. **Not part of this:** the tax invoice for the commission (PR 3.5), Mondapac's own GST figures (PR 3.6), and a message to sellers
   before it starts (FE-20261227-commission-gst-seller-notice).

## Addendum, 2026-12-27: the seller's warning near the registration limit

Tax section PR 4.2. The tax adviser answered question 8: the last 12 months count, and so does a projection of the next 12.

1. **The numbers are a law and tax rule** (ADR-0076), `seller-registration-warning`: the limit, the share of it that warns,
   whether refunds are taken off and the days of the projection. It replaces the settings "warning threshold" and
   "percentage" of decision 6.2, which took effect at once and which nothing read.
2. **Two choices are ours until the adviser answers**, on the cautious side: refunds are not taken off, and the projection is
   the pace of the last 90 days. An admin changes them without a release.
3. **`reporting` works it out** from its own `seller_tax_facts` when the seller opens the dashboard. Nothing is stored.
4. **Decision 2.1 is widened by one reader.** `reporting`'s adapter of this warning may ask `sellers` whether the acting seller is
   registered now, because the warning is only for a seller who is not. It asks for that seller alone, and works out no
   tax. Everybody else still asks `tax`; the import rule names the two files.
5. **The seller only** (decision 6 stands): no admin list, no event, no log of who was warned. It is information, not
   advice, and closes nothing.

## Addendum, 2026-12-27: the report of Analytics > Tax

Tax section PR 2.3.

1. **`reporting` reads two things of `tax`** through its facades, by one adapter and one provider file: which adviser
   topics are open, and Mondapac's recorded statuses with the days they started. The facade gives the dated periods, not
   only the status of today, because a report is about days that have passed. It gives no letter, reason or author.
2. **An amount is shown only where the topic is open.** A part that waits, or that nobody recorded, is unknown and never 0, also
   in a total: there is no amount to pay while a side is unknown, and no refund while any row is or a sale has no saved tax.
3. **GST charged on deliveries while Mondapac was not registered** (note of 27 December, PR 1.8, point 1), or without a known status, is shown on its own and
   is in no total. Whether it is owed stays a question for the adviser.
4. **The dashboard shows the same figure** through `ReportingKpiFacade.marketplaceOwnTax`, under the page's own protected key. A
   contract test names its one caller.
## Addendum of 27 December 2026: the buying gate is a rule an admin changes (ADR-0076)
This changes where decisions 3.4 and 3.8 are read, not what they say. Decision 6.2 is unchanged for the rest.
1. Whether the gate is on, and whether a later difference warns or closes, are the two values of the law and tax
   rule `buying-gate`. `sellers.taxRegistrationGate` of the Market file is its starting value; missing still means on
   and `warn`.
2. A change that can close more sellers (switching on, or `close` while on) waits 72 hours, so that sellers can be told and
   a mistake stopped. Before it is confirmed the admin sees how many approved sellers would close today. A change that
   opens sellers can start at once: it ends a wrong closing. Only what replaces a version that cannot be read
   waits 72 hours whatever it does (ADR-0076 point 3.3). The other admins get a bell notice of every change.
3. When the rule cannot be read, `sellers` keeps the last good answer, so nobody closes because of the fault. The one
   exception is a process that never read it: it takes on and `warn`, so sellers without a settled answer are closed for
   its requests until the rule can be read. In a Market without a register lookup that can be most sellers. Jobs and events never act
   on either guess: they get `sellers.unavailable` and try again, and the job that tells `search` waits.
4. `close` still needs new Seller terms first (point 3.8); the page says so next to the choice, and the platform cannot check it.
5. The gate being on is not the approval of real payments (decision 4.5), and nothing is switched on by this change.

## Note of 30 December 2026 (PR 3.5, tax invoices for the commission)

Mondapac's own tax invoice to a seller for the commission it kept, one per payout. Nothing is switched on.

1. **The documents belong to `commission-payouts`**, in tables of its own: the ledger there holds the commission and its tax. The
   buyer's invoices stay in `ordering`. Both use one loop, `platform/issued-documents`.
2. **Every commission is documented exactly once.** An invoice takes the orders of its payout, and the orders of the same seller that
   brought no money and so are in no payout. One posting stands on at most one document, held by a unique key.
   Only commission that carries a tax row counts: an order placed before Mondapac's registration is never on an invoice.
3. **Three locks:** the Market's switch `tax.commissionInvoice.enabled`, and the topics `own-registration` and `commission`. A note also needs
   `adjustment-document`. "Mondapac is registered now" is **not** a lock: orders placed while it was stay owed a document when
   the registration ends.
4. **Nothing is lost while a lock is closed.** The unit that makes a payout final, or that posts a refund, writes a task whatever the locks
   say. The tasks wait. This differs from the buyers' invoices, where the switch decides at the payment (note on PR 3.1, point 1).
5. **Numbers.** Each seller has two series, invoices `COM-7KQ4M-000001` and notes `CMA-7KQ4M-000001`, without a gap, held by triggers. The
   five characters are random, so two sellers who compare numbers do not learn how many sellers or payouts there are.
6. **Commission a refund gives back after the invoice** is an open question to the adviser, so it is a law and tax rule
   (ADR-0076), `commission-returned`: `own-document` (the start, the cautious one: a note for each refund, about a minute later) or
   `next-invoice` (taken off the seller's next invoice, and a note after `maxWaitDays`, 28, when no invoice came). An invoice never goes below zero: a
   return that does not fit waits for the next one or for its note.
7. **No name, number or reason in logs or audits.** The names and numbers of both parties are sealed under a key of the document.
   An admin sees those of the seller only with `sellers.business-details.view`, and each such read is in the audit log; without the key the amounts
   show and the seller is withheld. No message to the seller is sent: its text needs the owner's approval.
8. **Open for the adviser, before the switch:** own document or next invoice; the longest wait; and which document a shop gets for the
   GST on extra points it pays for (FE-20261230-seller-points-tax-document).
9. **Open in the build:** an order that brought no money, of a seller who never has another payout, gets no invoice
   (FE-20261230-commission-of-seller-without-payout).

## Addendum, 2026-12-30: which of Mondapac's costs are claimed back

Tax section PR 3.6, Mondapac's own GST figures. The tax adviser answered question 19: the GST in courier invoices and in
Stripe's fees is claimed back.

1. **The answer is a law and tax rule** (ADR-0076), `own-tax-costs`, with a choice for each of the two kinds of cost. The report asks which
   choice held on the day of each cost, so a change never moves the figures of the days before it.
2. **It needs no notice.** It changes an estimate that admins read. No order, payout or document is made with it.
3. **The adviser topics stay the gate.** A row whose answer is not confirmed waits, whatever the rule says.
4. **Refunds and Mondapac's own income:** the choice `refunds` of `seller-registration-warning` now counts for Mondapac too, because it
   is the same limit of the same law.
5. **Net revenue does not change.** Mondapac's GST stands under it on Analytics > Finance as figures of their own, under the key of the
   Tax report. Taking tax out of the delivery result and the fees needs the tax of each order's courier cost, which nobody records per order.
6. **Still open for the adviser:** costs from before the registration (none is claimed today), and the GST of deliveries charged while
   Mondapac was not registered (shown, in no total).
