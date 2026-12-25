# ADR-0065: `marketing` Owns Who Brought Whom; `loyalty` Only Counts Points

**Status:** Accepted, 2026-12-25. The project owner approved the marketing plan and said «ساخت»
(build) for all its phases on 2026-12-24. Drafted from section 16 of that plan and the conditions of
its review (R13, R16, R19, R22); reviewed on the pull request that carries this text.
**Relates to:** ADR-0001 (no vertical in core), ADR-0003 (Market scope), ADR-0008 (module contracts),
ADR-0018 (authorization), ADR-0004 (one schema per module).

## Context
A buyer can come through a friend's code (`promotions.referrals`) or a shop's invite link
(`customers.seller_attributions`). Each table keeps one row per buyer, but the two do not see each
other, so one buyer can bring a reward to a friend and a lower commission to a shop. The plan adds
shops that refer shops (phase 3), a source on every order (phase 4) and points (phase 6). Without one
owner, each of them would answer "who brought this buyer?" in its own way.

## Decision

### 1. Who owns what

| Question | Owner |
|---|---|
| Who brought this buyer or this shop? Under which terms? Which campaign? | `marketing` |
| How many points does a buyer have, and why? | `loyalty` (phase 6) |
| Codes, coupons, discounts, the friend referral's state and its reward | `promotions` |
| Store credit, and what a reward is paid in | `wallet` |
| The plan or level of a buyer | `memberships` |
| Invite links and whose exclusive customer a buyer is | `customers` |

`loyalty` keeps a ledger of points and nothing else. It never decides who referred whom, gives a
coupon or moves money; it asks the owners above. `marketing` never holds a balance of any kind.
A reward for a referral, in points too, starts from marketing's source.

### 2. One source, claimed before the effect
- `marketing.account_sources` has one row per Market and buyer account: a friend or a shop.
  `marketing.seller_sources` has one per Market and shop: the shop that referred it. The primary key
  makes the rule, not the code.
- `promotions` and `customers` check their own rules first, then claim the source, then write their
  own row. The first valid claim stays. The same claim can be repeated, so a door that failed after
  its claim can be tried again; another door is refused.
- A claim is made before the first order (each door already refuses a buyer who has ordered). A buyer
  who becomes a shop's exclusive customer later has a separate agreement: it takes nothing back, and
  it does not change the source.
- When a referral is about to be paid, `promotions` asks for the source again. A referrer who is not
  the source gets nothing (`OTHER_SOURCE`).
- If the source cannot be read or claimed, nothing is written and nothing is paid.

### 3. The direction of the dependencies
`marketing` imports `promotions` and `customers`, so they cannot import it. `customers`, the lowest of
the three, publishes the interface and an empty registry; `marketing` registers itself at start. Until
it does, every question fails.

`marketing` also reaches `sellers` and `commission-payouts` through `promotions`, so neither of them may
import its facade. The shop referral itself (phase 3) is a use case of `marketing`: it claims there.
Where a commission needs the source of a shop, `commission-payouts` publishes a port of its own and
`marketing` registers in it, as above.

### 4. The rows that exist
They stay where they are. A repeatable job copies them through the owners' facades, never with SQL
across schemas: every friend referral, and every active attribution. For a buyer with both, the
earlier one is the source. A stored source never changes: an attribution that an admin restores later
gives the shop its terms back, as a separate agreement, and is not the source. Until a buyer's row is copied, a claim asks the two owners first, so the
order of
deployment and copy does not matter for a claim; the worker goes out before or with the API, because
an old worker pays without asking for the source. An API node of the version before can still write past
marketing during a deployment; the job copies those rows too. Going back means dropping the two tables.

### 5. What leaves a module
The tables hold ids, a kind and an instant: no name, address, card or email. Whether two people share
an address, a card or a bank account is compared inside the module that holds the data, and only
"same", "different" or "unknown" leaves it. "Unknown" goes to a person; it is never a silent yes or no.

## Consequences
- A buyer who used a friend's code is refused by a shop's invite link, and the other way round. The
  pages already have an answer for "not eligible"; no text changes.
- A claim is one more read and write on two rare actions. Checkout does not read these tables.
- `promotions` and `customers` keep their own rows and their own uniqueness as a second guard.
- A buyer who already has both older rows and came by the friend first keeps the shop's terms: nothing is
  taken back. From now on nobody new gets both.
- `sourceOf` answers null for "nobody" and for "not copied yet". A module that reads it for money must
  ask the older owners too, as `promotions` does, or start after the copy has finished once.
- After an account is deleted its row holds only ids. It may stay 12 months after the deletion, or 90
  days after the referral's last decision if that is later (Hassan; a lawyer confirms the periods). The
  purge, with its DELETE grant, comes with the mark below, in the next pull request.
- An agent as the source of a shop needs a change of the CHECK and of this ADR.
- The mark that stops a deleted buyer from getting a first reward again (R22) is not a source: it is
  kept by `identity`, which knows the email, for 24 months, and comes in the next pull request.
