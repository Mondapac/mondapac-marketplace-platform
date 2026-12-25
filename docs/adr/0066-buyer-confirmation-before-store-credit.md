# ADR-0066: A Buyer Confirms With an Emailed Code Before Spending Store Credit

**Status:** Accepted, 2026-12-25. The project owner approved the wallet design of 25 October 2026,
whose section 9 asks for a fresh confirmation and a lock after a change of the sign-in details, and
approved the build of the marketing plan on 24 December 2026. Reviewed by Ali (CTO), Hassan
(security) and Mojtaba (database) as the specification of marketing 3.1e.
**Amends:** ADR-0018 (step-up exists for sellers and admins only).
**Relates to:** ADR-0003 (Market scope), ADR-0005 (time), ADR-0008 (module contracts), ADR-0025.

## Context
Store credit is money that a stolen session or a stolen mailbox could spend without a card check.
ADR-0018's step-up is a two-step code from an authenticator app. Buyers have none, and an account
made with an emailed code or with Google has no password to ask for either.

## Decision
1. **A third audience.** A step-up action can belong to `customer`. Its first is
   `wallet.credit.spend`. It is always locked on (no shop or admin can turn it off), the seller and
   admin routes refuse its key, and only its own check opens it.
2. **The factor is a six-digit code to the account's verified email.** It has the sign-in code's
   rules (lifetime, attempts, resend gap, daily lock, hourly cap) but its own table, its own HMAC
   label and its own counter: a sign-in code never confirms, a confirmation code never signs in,
   and wrong codes here never lock the sign-in.
3. **The proof is the existing one** (`identity.step_up_proofs`), bound to the session. It lasts at
   most 24 hours, and 10 minutes above the Market's credit limit. It is not used up: a declined
   card does not ask for a new code.
4. **A change of the sign-in details locks credit for 48 hours**: password changed, reset or first
   chosen, email changed, sign-in provider connected. The same unit removes every open code and
   confirmation of the account, in every session. No code opens the lock.
5. **One question for other modules:** `IdentityFacade.creditSpendCheck`, answered `allowed`,
   `confirmation-required` or `locked`. The caller counts the credit and says only whether it is
   above the limit. Any failure refuses the credit; paying by card is never affected.
6. **Times are Market configuration** (`identity.creditConfirmation`), with 48 hours as the least
   lock and 24 hours as the longest confirmation. A Market without it, or with it off, spends no
   credit.

## Consequences
- An intruder who holds a session and the mailbox can still confirm. The lock covers the case where
  they changed the details to get in; the limits and the daily count bound the rest.
- A buyer who changes their password waits 48 hours before spending credit. The mails that report
  the change will say so before the switch goes on.
- Nothing scores risk yet, so "high risk asks again" of the design is a registered future item.
- Another buyer action that needs a confirmation gets its own key and its own check, not this proof.
