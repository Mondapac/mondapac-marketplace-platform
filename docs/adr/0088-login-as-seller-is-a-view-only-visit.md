# ADR-0088: "Login as Seller" is a view-only visit with a session of its own

Status: Accepted (31 December 2026). The owner chose "view only". Ali (CTO) and Hassan (security) in the design
review of SEL-08. Decides what ADR-0034 decision 12 left open and what the identity design reserved for SEL-08.

## Context

- SEL-08 and IMP-06: support must be able to see a seller's panel as the seller does, and every visit is in the
  immutable audit log. Support never gets, knows or types a seller's password.
- ADR-0018: the actor of a use case is always the real person. ADR-0019 R3: no AI in such a session.
- Identity rulings of 8 October 2026 (Hassan I2 (c), decided by Ali): which events end such a session, in the same
  unit of work, and a new check on every request.
- The seller panel is another origin than the admin panel (ADR-0034), so the admin session's cookie never reaches it.

## Decision

1. **View only.** The admin sees pages and changes nothing. Two locks, both closed by default:
   the HTTP guard refuses every unsafe method (`access.acting-as-refused`) except the sign-out, and the use-case gate
   refuses every use case that does not declare `whenActingAs: 'allow'`.
2. **What can be read.** A permission has the mark `readableWhenActingAs` or not; the visit holds exactly the marked
   seller keys, never a key that edits. Not marked: Cost, exports, the payout account, the team, the customers of the
   store, discounts and campaigns (they have only a key that manages). A new use case or key stays closed until its
   author opens it, and the checked-in list `access-declarations.json` shows that in review.
3. **The actor** has the population `seller` and the id of the store, so the seller's own reads work unchanged, but
   its account is the **admin's**. The marker `actingAs` holds the owner's account. The marker is minted by the
   authenticator only; a copy or a hand-made one is refused.
4. **Own tables.** `identity.acting_sessions` and `identity.acting_session_views`. An opening is never a row of
   `identity.sessions`, so no code that reads or ends a seller's sessions can take it for one.
5. **Opening.** The key `identity.seller-panel.open` (protected), a reason from a closed list, and a two-step code given
   for this one store. Only an approved store with an active owner. At most one opening per admin and 20 in an hour.
6. **Same host, same cookie.** The seller panel's own host takes the visit. The admin panel answers a link whose
   fragment is a secret of 256 bits: it works once, for 60 seconds, and never reaches a server log. The page
   `/support-session` swaps it for the session cookie only after a press on Continue, and never replaces the session of
   a seller who is signed in there.
7. **Lifetime.** 30 minutes, 15 minutes without use, and never longer than the admin session it came from. The two
   reads the frame of the panel repeats by itself (the task count and the store status) say so in a header, as the admin
   panel's bell does. They are no use of the visit, and no page in the audit log.
8. **The end.** Every trigger of the 8 October ruling ends the visit in its own unit. The authenticator checks the admin,
   the permission, the admin session, the owner and the access of the store again on every request.
9. **The audit log.** `identity.seller-panel.opened` (with the reason), `.viewed` (one row per page and record of a visit,
   written **before** the answer; when it cannot be written the page is not shown) and `.closed` (with the cause). The
   actor is the admin, `acting_as_id` is the owner's account.
10. **The panel** shows a banner on every page, also on those without a shell and in the open phone menu: the store, the
    admin, when it ends, and Close. No assistant, bell, alert sound or account pages.

## Consequences

- To change something for a seller, support uses the admin panel's own tools, or tells the seller what to press.
- A page whose reads are not opened says that there is no access. Opening one more read is a one-line change with a
  security review.
- The seller is not told about a visit. A line in the seller's Activity would be a feature of its own.

## Alternatives considered

- **Let the admin also change things:** each write would need its own rule for who is responsible (price, certificate
  promises, orders). The owner chose view only.
- **A host of its own for visits:** cleaner cookies, but one more address, certificate and build for the same pages.
- **A row in `identity.sessions` with a flag:** every reader of that table would have to know the flag. One that
  forgets it gives an admin a seller's rights.
- **A one-time password or the seller's own sign-in:** forbidden by SEL-08.
