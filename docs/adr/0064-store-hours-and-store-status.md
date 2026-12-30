# ADR-0064: Store Hours and Store Status Belong to `sellers`, for Every Seller

**Status:** Accepted, 2026-12-24 (owner decision). The project owner approved the seller panel
upgrade design v3.5 and said «ساخت» (build) for its phases 0 and 1. Drafted from section 5 of that
design and the conditions of its review (R4 to R11, R18, R19); reviewed on the pull request that
carries this text.
**Supersedes:** ADR-0044 decision 4 (opening hours are restaurant data, never in core).
**Amends:** SEL-28 in [`docs/features/01-sellers.md`](../features/01-sellers.md) (a seller without
hours follows the Market's hours, not "always open").
**Amended by:** ADR-0069 (decision 5: at checkout the Market's week counts as the store's own).
**Relates to:** ADR-0005 (time zones), ADR-0001 (no vertical in core), ADR-0003 (Market scope),
ADR-0008 (module contracts), ADR-0018 (authorization), ADR-0044 decisions 3 and 5.

## Context
One Market-wide setting (days, opening, closing: `order-acceptance-business-days`, `-opens`,
`-closes`) stands for the hours of every shop. It decides when Instant and Same day are offered and
how the acceptance deadline of Scheduled and Pickup orders is counted. A shop that is closed on
Monday can lose a Sunday order on Monday at 11:00, automatically and at its own cost. No seller can
state their hours, a holiday or a short pause.

ADR-0044 decision 4 gave hours to the restaurant vertical. Every shop needs them, and `ordering`
(core) must read them, which core may not do from a vertical.

## Decision

### 1. Ownership
`sellers` owns weekly hours, special days and store status (busy, paused, closed for days) for every
seller. No table or rule names a vertical. The restaurant vertical adds only its own data on top: the
last order time before closing and the cooking time. Its "closed now" and "busy" are the shared
status, not a second one. Its order policy (order ahead for later the same day only) stays with it.

### 2. Time model
- All times are in the store's own zone: the approved operating zone, else the Market's zone, as
  today (`operatingZones`). One schedule per seller; hours per location are a later change.
- A **period** has a start day, a start minute and a length above 0 and at most 24 hours. It belongs
  to the day it starts on, also when it passes midnight. A day can have several.
- The length is wall-clock time: 22:00 plus 6 hours closes when the clock says 04:00. The two ends
  become instants through the zone, and open minutes are real elapsed minutes, so a daylight-saving
  change inside a period is counted at its real length.
- Overlap is refused in the unit that saves, under the seller lock: inside a day, with the day before
  and after, Sunday night with Monday, and a special day with its neighbours. Touching is allowed.
  A version refuses the second of two members who edit at once.
- A **special day** is a local date, not an instant. It is either closed or has its own periods, and
  it replaces the whole week entry of that date.
- **Status** is one of: open; busy (extra minutes, until an instant); paused (until an instant, at
  the latest the store's first opening on a later local date); closed for days (first and last local
  date, the first may be today and then starts at once). Busy and paused never run together.

### 3. Precedence
Closed, then paused, then the special day, then the week. Closed and paused only take time away; they
never open a store that its hours close. A closed date removes the periods that start on it. The tail
of a period that started the evening before stays open, unless the store is closed "at once", which
stops everything at that instant. Busy changes no hours: it only adds preparation time to new orders.
Open minutes are therefore the minutes of the hours, without paused and closed time.

### 4. What each status does to new orders
| Status | Instant, Same day | Scheduled | Pickup |
|---|---|---|---|
| Open | while open | windows inside open time | yes |
| Busy | yes, more preparation time | the earliest window is later | yes, later "collect from" |
| Paused | no | windows after the pause | yes, "collect from" after the pause |
| Closed for days | no | windows after reopening | yes, if the store opens within 7 days |

- Outside its hours an open store acts like a closed one for new orders: no Instant or Same day, and
  Pickup if it opens within 7 days. Pickup has no chosen time; the buyer sees "collect from".
- The server checks the whole scheduled window, start and end, not only the browser.
- Status is judged when the buyer places the order. If a pause or a closing begins before the
  payment arrives, the order is still accepted.

### 5. A seller without hours: day one changes nothing
*(Superseded by ADR-0069, 2026-12-25, for what checkout offers; the deadlines stand.)* A seller with no weekly hours follows the Market's hours, and `sellers` resolves this once for all
readers. The answer says whose week it is (`store` or `market`). For a `market` week `ordering` keeps
exactly today's rules: the fast methods and the acceptance clock follow the Market's hours, scheduled
windows are not limited to them, and the grace of decision 6 is calendar time. Only time that a
special day or status of the seller covers follows this ADR: a window that touches it is checked, and
a grace that touches it is extended. So one short pause does not change a store's rules for good.
Busy covers no time: it changes no hours, so it never extends a grace or an acceptance deadline.

### 6. Deadlines are fixed once
A deadline is worked out and **stored** when its clock starts. Later changes of hours, status or
Market settings do not move it. Otherwise closing the store would be a way out of an automatic cancel.

| Deadline | Fixed at | Rule |
|---|---|---|
| Accept by, and the health target | payment | Fast methods: clock minutes, as today. Scheduled and Pickup: open minutes of the store, never after the window starts |
| Ready (automatic cancel) | acceptance, by hand or at payment | the LATER of today's rule (promise plus the Market grace) and the end of the next working day |
| Collect (automatic cancel) | the ready mark | the LATER of today's rule (ready plus the Market grace) and the end of the next working day |

- The next working day is the first local date after the date of the promise or the ready mark on
  which the store opens. Its end is the end of the last period that starts on it. If the walk
  (decision 7) finds none, today's rule alone is worked out and stored.
- Today the last two are worked out at each read. They become two nullable columns of `ordering`'s
  seller order, so build PR 1.3 has a migration. An empty column means only an older order, or one
  whose clock started while the switch was off; it keeps today's calculation. Amended 30 December
  2026: the collect deadline is stored at every ready mark, also while the switch is off (ready plus the
  Market grace), because the buyer's order page and email promise it.
- The preparation promise itself stays as today. Counting it in open minutes belongs to SEL-29.
- The repeating sound is not a deadline: it asks at each poll whether the store is open now.

### 7. There is always a deadline
- The walk over days gets a limit well above the longest closing: 60 days for a closing of at most
  30. The highest value the closing setting accepts stays at least 14 days under the walk.
- A week without any open period is never saved; to stop orders, the seller uses Closed. Closed
  special days and closed dates that follow each other, with only weekly days off between them, count
  together against the closing limit, so the limit cannot be passed with special days.
- Very short weeks can also fail: 120 open minutes at 30 minutes a week take four weeks. A save after
  which the Market's acceptance minutes cannot be reached inside the walk is refused, and checkout
  does not offer Scheduled or Pickup when the deadline cannot be worked out.
- Payment confirmation works the acceptance deadline out **before** it commits stock or captures
  money, and uses that same schedule until the order is written. If the schedule gives none at the
  later payment instant, the deadline found by the first check is stored.
- "None" is a real answer, not a failed read, and repeating it for ever would keep the buyer's money
  held. After a limited number of tries the hold is released and the order is cancelled, the way
  `stock-unavailable` is handled today. No order is captured without a deadline.
- A repeat after the capture (the capture passed, the write of the order failed) never cancels for
  this reason: the money is taken, so "none" then uses the Market's week. PR 1.3 must recognise this
  case and test it.

### 8. Reader contract
- `sellers` publishes one batch read: up to 100 seller ids in, one schedule per distinct id out (zone,
  whose week, periods, special days, status, version). A cart with several sellers needs one call. It
  is in process only, callable for a buyer, a seller and the system actor.
- The questions "open at", "next opening" and "add open minutes" are pure functions published with
  the contract, written once, taking the instant as an argument. `ordering`'s domain may not import
  another module, so its own port hands it the answers. No module copies the rules.
- Every id gets an entry: a schedule, `unreadable`, or `no-approved-seller`. None is silently absent or
  "always open". One bad schedule does not fail the others; the Market's hours being unreadable, or
  the read itself failing, fails the whole call. A reader treats `unreadable` as a failure for that
  seller, and an order with one such seller as a failure of the order.
- `no-approved-seller`: an order already placed goes on (payment, acceptance, ready mark) with the
  Market's week and zone, as today. New orders are refused and buyer pages show no hours.
- On a failure nobody guesses:

| Reader | On failure |
|---|---|
| Payment confirmation | stops before stock and capture, retries (a failed read passes; "none" is decision 7) |
| Accept by hand, ready mark | nothing is written, the seller tries again |
| Delivery options, checkout | "check unavailable", as today |
| Deadline jobs | use the stored deadline; a row that needs a read waits for the next run |
| Buyer pages, "Open now" filter | hours are hidden; never shown as open |

- An "open" answer is never stored or indexed alone. It carries the instant of its next planned
  change. A cache keeps it until then or for 60 seconds, whichever is shorter, because a pause by
  hand is not planned. Checkout and payment always read fresh.
- The pause reason is for Mondapac only and is not in the contract. The closing message is public.

### 9. Accepted orders when the store closes
Before a closing is saved, the seller confirms the list of open orders in those days. A list that
changed since it was shown is shown again. `sellers` asks through its own port, bound to `ordering`
outside the module (as for the seller health signals), because `ordering` already imports `sellers`.
The confirmation cancels nothing and moves no deadline.

### 10. Limits, permissions, switch
- Per Market, in admin settings: the longest pause, the busy steps (15, 30, 45), the closing limit
  (30 days), the days ahead for Pickup (7), and the number of periods and special days.
- Keys: `sellers.store-hours.view`, `sellers.store-hours.manage`, `sellers.store-status.manage`. A
  change needs no admin approval, takes effect at once, and is audited with the member.
- One Market switch, off by default, covers decisions 4 to 7 in `ordering`. Off means exactly today's
  behaviour; turning it off again keeps deadlines already stored. It is turned on only when every API
  and worker node runs the version of PR 1.3: an older one does not see the stored deadlines and would
  cancel too early. For the same reason it is turned off, and the stored deadlines have passed, before
  a rollback to an older version. No panel or buyer page shows hours while it is off.

## Consequences
- Pausing has no direct effect on seller health. The admin sees the total pause of the last 30 days,
  because repeated pauses can hide a store that avoids orders.
- A closing that starts after an order was marked ready does not extend its collect deadline; the
  confirmed list is the seller's warning.
- Payment confirmation now depends on the hours read for every seller of the order. It is the same
  database, so the added risk is small.
- ADR-0044 package R3 shrinks to last order time and cooking time, and no longer waits for SEL-20.
  The accept timer of its decision 5 uses "next opening" from this contract, and the trading day of
  its decision 3 is the period's start day here.
- Changing the Market's hours changes every store that has none of its own, for new orders only.

## Alternatives considered
- **Hours in the restaurant vertical, copied for shops:** two sets of rules for one question, and core
  cannot read a vertical.
- **Hours in `ordering`:** the store page, search and the panels need them without an order.
- **Seller custom attributes (SEL-20):** not built, and overlap and time-zone rules do not fit a
  generic field.
- **Opening and closing time per weekday:** cannot hold a period past midnight or two periods a day.
- **Work deadlines out at each read:** no new columns, but a change of hours would move the deadline
  of a paid order, and the jobs could not select due orders with an index.
- **Store an "open" flag kept by a job:** wrong between two runs, and one more thing to repair.
