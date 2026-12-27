# ADR-0067: A Commission Reward Lowers the Commission Itself

**Status:** Accepted, 2026-12-25. The project owner approved the marketing plan and said «ساخت»
(build) for all its phases on 2026-12-24. Reviewed as a specification by Ali, Mojtaba, Hassan and
Mohammad before the build, and on the pull request that carries this text.
**Amends:** ADR-0007 decision 8 (what the platform's commission on a line is).
**Amended by:** ADR-0073 (2026-12-25; decision 7: the key is the adviser topic `commission`, alone since
27 December 2026: `promotions.gstRulingConfirmed` is gone)
**Relates to:** ADR-0065 (who brought whom, and the direction of the dependencies), ADR-0018, ADR-0024.

## Context
A shop that brings another shop, or is brought, can earn a lower commission rate for some months or an
amount off its commission (marketing plan, section 8). It is never cash. The plan leaves open where the
reward is written, when it counts as spent, and who decides that it was earned.

## Decision
1. **The commission is less; there is no credit.** A commission row of the seller ledger is what is
   really taken: the commission at the rate frozen on the line, less the reward. The row keeps the part
   not taken (`reward_amount`), as it keeps what an exclusive customer saved. There is no new ledger
   kind, so payouts, statements and reports stay right without knowing about rewards.
2. **The lowest rate wins; rates never add up.** A reward's rate counts only below the line's own
   rate. An amount then takes what is left. A line's commission is never below zero.
3. **It is counted in the quote.** Mondapac's share of a discount on goods is capped by the commission
   left after the rewards. What was never under that cap (free delivery, special campaigns) still is not.
4. **It is held when the order is stored, never more than the quote counted.** Paid: used. Cancelled:
   given back, by the event, with a sweep behind it. A hold that fails never stops a buyer: the
   seller pays the full commission of that order.
5. **A refund the seller bears gives back the refunded share**, also to a reward that has ended (it is
   then lost). When Mondapac bears the refund, or a dispute is lost, nothing was given back to the
   seller's sale, so the reward stays used.
6. **`marketing` decides, `commission-payouts` keeps.** `marketing` pushes a grant, or the end of a
   source, through a facade that only the system actor can use. ADR-0065 decision 3 describes a port
   for a commission that must ask; nothing here asks, so there is none. A grant can be repeated. A
   closed source never gives again, also when it is closed before the grant arrives.
7. **Nothing while the tax answer is open.** The Market's `promotions.gstRulingConfirmed` is asked
   again at the grant, the quote and the hold; a missing value means no. What an order holds already is
   finished whatever the key says.

## Consequences
- Four tables in `commission_payouts`: the sources, the rewards, the holds and their insert-only
  movements. What a reward has given is a counter that must equal the sum of its movements; the tests
  check it after every case, and the reconciliation should too before the first Market opens.
- Every unit takes its locks in one order: source, the sellers' lower rates by seller id,
  holds, rewards by id, and only then reads the ledger.
- An order that is never paid ties up its part of a reward until its payment window ends.
- The buyer never sees a reward: it is not in any answer of checkout.
- Going back to the version before is safe while no Market gives rewards. After that, the ledger rows
  stay right, but held rewards wait until the new version is back.
