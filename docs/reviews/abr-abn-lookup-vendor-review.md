# Vendor review: ABN Lookup web services (Australian Business Register)

**For:** sellers slice 4b, the register adapter `abr` (domain design 7.7 and 11.1). **Date:** 2026-12-25.
**Type:** new vendor. **Read:** the public pages listed at the end, through a page reader that gives
summaries and short quotes; the full agreement text was not copied here. **Not used:** an access
key. No call was made to the service. This is not legal advice.

**Verdict (Ali, cto, 2026-12-25): accepted with changes, all applied here.** The use is permitted
(clause 1). The adapter may merge with AU on `none`; AU is switched on only after the conditions
below. One PR, no ADR, no new package. Clause numbers are inferred from the order on the page.

## What we use it for
One lookup by ABN when a seller saves or submits their number, or a reviewer asks again. We keep the
outcome, the mismatch flags and the time. We do not log or resell what the register says, and keep one value of it only:
the business name, encrypted, when the Seller Owner confirms it as their own (PR 2.2, switched on per Market).

## Cost
Free. Nothing to install; no package was added. Leaving costs one click
(the switch "Check ABNs automatically"): reviewers then check by hand, as today.

## The agreement, as read (version 9.9.7 of the site)
| Point | What it says | What we do |
|---|---|---|
| Licence | Non-exclusive, non-transferable | The key belongs to Mondapac's legal entity, one per Region Stack |
| Passing on | Clause 2: relevant extracts may go to third parties at our own risk. Commercial use is not mentioned | The Owner sees the name of their own ABN, once `showRegisteredName` is on (PR 2.2). This rests on clauses 2 and 5, for name, type and status only |
| Misleading use | Clause 3: no false, misleading or deceptive use | A match is never called a verification |
| Endorsement | We must not suggest that the Commonwealth endorses us | The seller reads "Matched with the official register", never "verified" or "approved by" |
| Withdrawn data | On notice we must delete all copies of information they withdraw | A confirmed name can be deleted, also from an approved application: "Delete the registered name" on the seller page of the admin panel (PR 2.2). A name that was only shown is not stored |
| Availability | As is, may change or stop; no service level | Every failure is "could not be checked now", and a reviewer checks by hand |
| Ending | We may stop at any time; they give 30 days' notice, and may suspend access to protect their interests while they look into a suspected breach | The adapter can be off at any time without a release of code |
| Liability | They exclude it as far as the law allows; **we indemnify them** for claims from our use, unauthorised use included (clause 15), no cap | The owner accepts this by registering; a leaked key is replaced at once |
| Storing, call volume, secrecy of the key, attribution | Not mentioned, which is not a permission | Own limits: 5 new numbers per account, 30 per origin and 1,000 per Market in 24 h |

## Risks
| Risk | Likelihood | Impact | Answer |
|---|---|---|---|
| The key travels in the address of the request (the JSON page shows no other way) | Certain | Medium: the data is public, but we answer for what others do with our key | https only, fixed host, no redirect; the address and the client's errors are never logged |
| The service is down or slow | Medium | Low | 5 s, no retry, "could not be checked now" |
| The JSON form changes: the register publishes the address and parameters, not a sample answer | Low | Medium | Exact reading; anything else is a failure, never "not found" |
| "Not found" is sticky and blocks approval | Low | Medium | Only "No records found", the text of the Exceptions page, counts. "No record found" and "Search text is not a valid ABN or ACN", which other callers report, are failures until seen with our key |
| A match read as proof of ownership | Medium | High | The reviewer page says a match does not prove control; nothing is approved because of it |

XML (SOAP or a form post) could carry the key in the body, but needs an XML parser package. Design
12 prefers JSON when it is enough, and it is.

## Before "Check ABNs automatically" is turned on for AU
AU names the adapter `abr` since Connections PR 2 (2026-12-27). A Platform Administrator turns it on in Settings > Seller
sign-up, after the points below. Saving the key turns nothing on. The key test asks one fixed public number (the Tax
Office's own ABN), at most 10 times an hour for one admin and 30 for one Market.

1. The owner reads the full agreement, accepts it for the legal entity and keeps a dated copy. The GUID
   goes into Settings > Connections, sealed (ADR-0080), with a named owner.
2. With that key, on a development stack, ask for one active company, one sole trader, one cancelled
   number, one number that passes the check but was never issued, one business never registered for GST,
   one whose GST was cancelled, and the register's published test
   numbers: suppressed 34 241 177 887, replaced 30 613 501 612, re-issued 40 348 075 953, several GST
   periods 76 093 555 992. Correct the written fixtures in `abr.spec.ts` where they differ,
   above all the "not found" texts.
3. Check that no proxy, trace or access log of the stack keeps outbound addresses with their query.
4. A reviewer must be able to clear a wrong "not found" (Hassan). Built in seller sign-up PR 2.1b: "Ask the register again" on the seller page of the admin panel.
5. The log lines `connections.not-opened` and `key-refused` reach an operator, and someone owns the register's
   notices about withdrawn data. The way to delete a name is built (PR 2.2).
6. Turn the switch off once and check that a save asks nothing.

`showRegisteredName` is a switch of its own and stays `false` when the switch goes on. Before it goes on: every API and
worker node runs PR 2.2, and points 1 to 5 are done with the real names of the test numbers looked at.

## Sources
- https://abr.business.gov.au/Tools/WebServicesAgreement
- https://abr.business.gov.au/Documentation/WebServiceRegistration
- https://abr.business.gov.au/Documentation/WebServiceResponse
- https://abr.business.gov.au/Documentation/Exceptions
- https://abr.business.gov.au/json/
- The JSON answer's fields and the refused-key text, from the public code of other callers:
  `StephenAbbott/opencheck` `backend/opencheck/sources/abr_australia.py` and
  `EmmmmDeee/Huntsman-Search-Engine-HSE-Termux-Android-Aarch64-Rust-` `src/abn_lookup.rs` (its comment
  says the refused-key answer was captured live on 2026-11-04; we did not repeat it)
