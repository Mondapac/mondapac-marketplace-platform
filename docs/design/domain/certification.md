# Certification — G2 domain design

**Author:** Mohammad (software-architect) — 2026-10-07
**Status:** G2 approved 2026-10-07. Ali (cto) signed; Hassan (security-tester) accepted with
conditions C1–C3, applied; Mojtaba's data design and Reza's `ux.md` complete; Jafar accepted with
changes, applied; ADR-0028 Accepted by the owner 2026-10-07. Reviews recorded in 19.3 and 19.4. The owner gets a Persian summary with the questions of
19.1 only.
**Updated:** 2026-10-08 (second): the seller-chosen time zone (`docs/reviews/sellers-spike-3-zone-source.md`, guardrail 3) applied to 2.3 T2, 2.4, 4.2 step 1 and rule 2, the facade table, 14.1 slice 1, S-1, 19.4 and ADR-0028 decision 8 (the job's status writes in 8.6 and the approve guard in 3.2 keep reading `sellerSummaries`: the stored status is never decisive): `approvedSellerZones` answers `{ zone, addressZone }` and the seller boundary is the earliest of three.
**Updated:** 2026-10-08: Q3 of `docs/design/domain/platform-audit.md` (Ali) applied to 3.7, 7.6, 11, 16.1, 19.2 item 13 and 19.4: the change reason lives on the revision only, never in an audit row.
**Ground truth:** `docs/modules/certification/brief.md` (G1 approved 2026-10-03; sections, rules,
owner answers and acceptance criteria are cited as "brief s5", "Q6", "AC 14"); ADR-0001, ADR-0003,
ADR-0004, ADR-0005, ADR-0006, ADR-0008, ADR-0009, ADR-0010, ADR-0012, ADR-0013, ADR-0015,
ADR-0016, ADR-0017, ADR-0018 (decisions 4 and 7), ADR-0019 (R1 to R4, R8, R9, decisions 5 to 10
and 12), ADR-0020, ADR-0022, ADR-0023, ADR-0024 (decision 6), ADR-0025; the amending ADR drafted
with this design, `docs/adr/0028-certification-claim-contract-amendments.md` (cited as
"ADR-0028 d3"); `docs/design/domain/platform-foundations.md` ("PF 6.2"),
`docs/design/domain/platform-persistence-and-events.md` ("PP 3.1"),
`docs/design/domain/identity.md` ("ID 8.1") and `docs/design/domain/sellers.md` ("SL 7.1"), whose
interfaces this design does not change (requests in 18); `docs/features/08-certifications.md`
(CERT-*), `10-versioning.md` (VER-07, VER-13, VER-14), `09-internationalization.md` (INTL-10,
-11, -12, -50); the `catalog` brief s5, s6, s10 and s11 where they touch this module; board
requests 13 (items 1 to 6) and 15 item 1 (`claude/tracks.md`). The code on `main` at `3f574b4`:
`modules/certification/` is an empty shell.

## 1. Scope

A design, not an implementation: a signature appears only where it is the contract.

- **Decided here:** the domain model (2), state machines (3), the single decision point
  `evaluateClaim` and the claim-text matcher (4), Market configuration and seeds (5), contexts
  (6), authorisation and the answer to board 13 item 2 (7), the boundary (8), documents and
  storage (9), personal data (10), audit and history (11), mail (12), the AI uses (13), slices
  (14), dependencies (15).
- **Not changed here:** the ports, facades and events of `identity` (ID 8) and `sellers`
  (SL 7). What this design needs from them, from `catalog` and from `platform/ai` is a request
  in 18.
- **In ADR-0028 (drafted with this design, Proposed):** the contract between `certification`,
  `catalog` and `ordering` that board 13 item 1 and board 15 item 1 ask for. This design applies
  it; where the two differ, the ADR wins once accepted.
- **In Mojtaba's data design** (`docs/design/data/certification.md`, written from this model):
  tables, columns, constraints, indexes, the single-statement reads of 4.2, retention jobs; his
  inputs are in 16.1.
- **In Reza's `docs/modules/certification/ux.md`:** screens, states and copy, and the table of
  brief s12; what the API gives the panels is in 16.2.
- **Left open, with the reason:** the questions of 19.1 need the owner; retention periods wait
  for counsel; the real AU
  issuer list and the manufacturer basis wait for the halal authority and legal (brief s11).

### 1.1 Brief slices and where they are covered
| Slice (brief s11) | Covered in |
|---|---|
| 1 Minimal type and seller certificate, one validity measure, `evaluateClaim` with seller basis and fail-closed default | 2.1, 2.4, 4.1 to 4.4, 7.4 |
| 2 Type seed with form settings, default basis and claim terms; issuer registry with expert reference; "which types" through `evaluateClaim` | 2.1, 3.5, 3.6, 4.6, 5.2 |
| 3 File storage client; drafts apart from locked storage | 9.1, 9.2, 14.2 |
| 4 File checks, server-made preview, authorised and audited download | 3.8, 9.3, 9.4 |
| 5 Add a certificate: draft, multi-page upload, review step, submit; in limited sign-in | 3.1, 3.2, 7.2 |
| 6 "My issuer is not listed" request and its queue | 2.1, 3.5, 7.2 |
| 7 Review queue and page with `sellers` data and named checks; approve the named submission, changes needed, decline; issuer confirmation; audit; minimal history; events | 3.2, 7.2, 8.5, 11 |
| 8 Withdraw by edit; resubmit; renew | 3.1, 3.2 |
| 9 Warning and expiry job in local time, with the expiry event | 3.1, 8.6 |
| 10 Structured badge data with "verified with issuer" | 4.5 |
| 11 Revoke with event; full history | 3.1, 11 |
| 12 Type and registry admin pages; the two issuer deactivation forms | 3.5, 3.6, 7.2 |
| 13 Versioned claim basis policy; manufacturer basis in `evaluateClaim` | 3.7, 4.2 |
| 14 Manufacturer certificate and coverage; review by another person | 2.1, 3.4 |
| 15 Expiry, revoke and suspend of a manufacturer certificate; warnings to Offer owners | 3.4, 8.3, 8.6 |
| 16 AIS-02 with `platform/ai` and the claim guard adapter | 13 |
| 17 AIA-01 | 13 |
| 18 Panel screens | 16.2; Reza's document |

### 1.2 Inputs from other documents
| Input | Answered in |
|---|---|
| Board 13 item 1, board 15 item 1: the amending ADR | ADR-0028; applied in 4 and 8 |
| Board 13 item 2: the access rule of `evaluateClaim`, badge data and the claim guard port, before slice 1 | 7.4 (no ADR change needed: the pair pattern of ID 8.1 and SL 7.1, and one named exception of the kind ADR-0019 decision 7 already admits) |
| Board 13 item 3 (done in SL 7.1): `reviewerBusinessDetails`; AI off for a new seller | 8.5, 13 |
| Board 13 item 4: the limited sign-in allow-list | 7.2 (column N); request I-1 in 18 |
| Board 13 item 5: the claim guard port in `platform/ai` part 1 | 4.6; request A-1 |
| Board 13 item 6: local storage review with the Object Lock criterion before slice 3; new dependencies with Ali | 9, 15, 17 |
| Brief s7 "left to G2" (state machine, two same-type certificates, resubmission cap, duplicate flag, file limits, parser sandbox, upload checks apart from the AI file pipeline, storage keys against ADR-0009 decision 6, quotas, retention, check texts, expiry cadence, zone read per query or stored, port names, `applies_to` and `PLATFORM_AUDIT`, claim-term shape, seeds, encryption key, who sees reasons, alert channel, permission keys, VER-14, events, issuer confirmation, AI details) | 3.1 and 2.3 T1; 7.5; 9; 3.1; 2.4; 4.1; 2.3 T4; 4.6; 5.2; 10; 7.1; 12; 8.3; 3.2; 13 |
| `Revision<T>`, `ContentHash`, `EffectivePeriod` (designed in SL 2.4) | Used as designed; nothing new (2.1) |
| SL 3.5 and 16.2 item 6: the claim-word data file of `sellers` "later supplied by the port that `certification` implements" | 4.6; request S-2 |
| `catalog` brief s6: "product and category data for coverage and policy through `catalog`'s events or a port decided at G2 with the amending ADR" | 8.2 (`CatalogReferences` port); ADR-0028 d9 |

## 2. Domain model

### 2.1 Aggregates
Every aggregate root carries `marketId` and `tenantId` (ADR-0003 decision 3, ADR-0001) and a
`version` (PP 10). References to other modules are ids: seller id (minted by `identity`), product,
variant and platform category ids (minted by `catalog`). Nothing is shared between Markets: a
type, an issuer, a policy and a certificate each exist in exactly one Market (brief s5, CERT-04,
INTL-50 as corrected).

```
CertificationType (code unique per Market)
  |-- TypeRevision (V1, 0..n; immutable)        settings, texts per locale, claim terms per locale
  |-- publishedRevisionId, status (active | inactive)
Issuer (one Market, one type)
  |-- name, accreditation reference, registered contact channels, expert-approval reference
  |-- state (proposed | active | closed-to-new | derecognised)
IssuerRequest ("my issuer is not listed"; one seller, one type)  --> sellerId, file refs
SellerCertification (one seller, one type)
  |-- Draft (editable working copy; file refs to draft objects)
  |-- Submission (V1, 0..n; immutable content)  --> ReviewCheck (0..n), IssuerConfirmation (0..1)
  |-- approvedSubmissionId, status, decisionHistory (V4, append-only)
ProductCertification (manufacturer certificate; admin-recorded)
  |-- ProductCertificationRevision (V1, 0..n; immutable: certificate fields, files, coverage)
  |-- approvedRevisionId, status, history (V4)
ClaimBasisPolicy (one per Market and type)
  |-- PolicyRevision (V1, 0..n; immutable row set), publishedRevisionId
UploadedDocument (one uploaded file; draft area until submitted)
```

| Aggregate | Holds | Invariants it owns |
|---|---|---|
| `CertificationType` | `code` (immutable, `^[a-z][a-z0-9-]{1,31}$`), `status`, the published revision. A revision holds: `verificationMode` (`THIRD_PARTY_DOCUMENT`, `SELF_DECLARATION`), `requiresIssuerRegistry`, `requiresDocument`, `requiresExpiry`, `defaultBasis` (`SELLER_REQUIRED`, `NOT_APPLICABLE`), `autoApproveSelfDeclaration` (only for `SELF_DECLARATION`), per locale of the Market: name, customer description, claim terms (4.6); a badge icon key from the design system's icon set (ADR-0017) | A revision is never edited; a save creates revision N+1 and publishes it in the same unit (brief s4 d 1), unless it relaxes a setting: then it waits `pending` until a second admin approves it (3.6; H1). `verificationMode` is fixed for a type code: no revision changes it; another mode is another type (H1). `defaultBasis` is never `SELLER_OR_MANUFACTURER` (brief s5, AC 4). `autoApproveSelfDeclaration` is false unless the mode is `SELF_DECLARATION` (CERT-11). Locales only from the Market's `supportedLocales` (INTL-10). Plain text; no uploaded SVG (brief s5). A type is never deleted; `inactive` refuses new certificates only (CERT-03) |
| `Issuer` | Type id, display name (public: it appears on the badge), optional official accreditation number, registered contact channels (email domain, phone, web page; 3.2 rule 7), expert-approval reference (who confirmed, when, a document or note reference), state, per state change the instant and admin account id | Never deleted (CERT-04). `active` only with an expert-approval reference (brief s5, AC 19). Back from `closed-to-new` to `active` only with a new reference and a second admin (3.5; H1). Belongs to one type and one Market; a certificate's issuer must be of the same type and Market (AC 11) |
| `IssuerRequest` | Seller id, type id, the typed issuer name (request text only; brief s4 a 3), file refs, state (`open`, `issuer-added`, `not-accepted`), the answer's reason code, the issuer id if one was added | The typed name never becomes an issuer field of a certificate (AC 11): there is no path from the request text to `Issuer` or to a submission; an admin creates the issuer separately |
| `SellerCertification` | Seller id, type id, status (3.1), the draft, the submissions, `approvedSubmissionId`, the open decision attempt (3.2 rule 4), the status history | At most one pending submission; a submission is created only from a complete draft (3.2); the approved submission is replaced only by approving another; `declined` and `revoked` are terminal for this certificate (brief s7); at most one non-terminal certificate per (seller, type) (T1); no seller-side request sets `marketId`, the seller id, a status, an issuer confirmation or a review check |
| `Submission` (entity of `SellerCertification`) | Submission number, kind (`initial`, `resubmission`, `renewal`), immutable content (issuer id, certificate number, issue date, expiry date as local dates, self-declaration tick and note for `SELF_DECLARATION`, document refs, per-field provenance for AIS-02, 13), `contentHash` (`Revision<T>`, SL 2.4), the type revision id it was made under, the seller's zone at submission, status (3.2), review checks, location and scope as read (Q5), issuer confirmation, the decision (reason code, optional text, reviewer, instant) | Content never changes; approval names the submission the reviewer saw (brief s5, AC 14) |
| `ProductCertification` | Status (3.4), revisions, `approvedRevisionId`, history. A revision holds: manufacturer name, type id, issuer id, certificate number, issue and expiry dates (local dates), document refs, coverage (product ids, each with the product revision id it was checked against (M3) and optionally narrowed to variant ids; CERT-41), the author and every admin who edited it, review checks, issuer confirmation, the decision | Coverage is part of the revision, so it never changes on an approved revision (ADR-0028 d7). The approver is not any admin who created or edited the record, a file or the coverage of the revision under review (Q3, AC 20). Brand alone is not coverage: the coverage list is explicit ids, never empty. For one product a revision holds either one whole-product entry or variant entries, never both (Q-C7). A coverage entry narrowed to variants matches only those (product, variant) pairs, never a query without a variant (L1); an entry matches only the product revision it records (M3) |
| `ClaimBasisPolicy` | Type id, the published revision. A revision is a set of rows `{ selector, basis }` where `selector` is a platform category id or a handling value (`SEALED_ORIGINAL`, `REPACKED`, `PREPARED`, `FRESH`) and `basis` is `SELLER_REQUIRED`, `SELLER_OR_MANUFACTURER` or `NOT_APPLICABLE` | Each change is a new revision (CERT-42, ADR-0012 d2), published at once when it only tightens and after a second admin's approval when it relaxes (3.7; H1); at most one row per selector in a revision; `SELLER_OR_MANUFACTURER` only on a platform-category selector, never on a handling value (M1); no row is needed for a default; a revision is never edited |
| `UploadedDocument` | Owner (seller id for seller files; none for admin-recorded manufacturer files), purpose (`seller-certificate`, `issuer-request`, `product-certificate`), media type found by inspection (never the client's), byte size, page count, the object keys (draft and, once submitted, locked), the keyed duplicate index (10.2), scan state (3.8), the hash of the stored bytes recorded when it became `clean` (M7), preview renditions | Usable (preview, submission, model) only in state `clean` (brief s5, AC 21); used only by its owner and for its purpose (L2). Its draft object is encrypted under the subject key like a locked one (M7) and is never in locked storage; its locked object is never overwritten (VER-07). The client's file name is not stored (brief s9) |

### 2.2 What is deliberately not an aggregate of `certification`
| Thing | Why |
|---|---|
| The certification tag on an Offer, its status and copies | `catalog` (ADR-0010 d2 and d3). `catalog` stores a copy of the decision for display and for selecting tags to ask again (ADR-0028 d3) |
| The Offer's handling and attestation | `catalog` (OFR-08). `evaluateClaim` takes "attestation recorded" as input (ADR-0028 d1) |
| Product, variant, platform category tree | `catalog`. Read through the `CatalogReferences` port (8.2) to validate coverage and policy rows |
| Seller access state, may-sell | `identity`, `sellers` (ADR-0022). `evaluateClaim` says nothing about selling (CERT-12) |
| The seller's time zone, legal and trading names, business address, the AI switch | `sellers` (SL 7.1, 7.6) |
| The order snapshot of a claim | `ordering` (VER-06, Phase 5) |
| Audit log | Platform (ADR-0004 decision 7); certification writes rows through the audit writer |
| The badge as shown, the store name on it | Storefront (Phase 6), from badge data (4.5) and `sellers`' published profile |

### 2.3 Modelling choices that need a reason
| Choice | Reason | Cost |
|---|---|---|
| A seller certificate is one record with V1 submissions; resubmission and renewal are new submissions of the same record | Brief s4 c 3 ("renewal: a new submission on the same certificate") and ADR-0009 decision 2 (approved one stays live while the next is reviewed); "approval names what was reviewed" becomes "approve submission N" | `withdrawn` and `changes-requested` are submission statuses beside V1's four (as SL 2.4 rule 1 allows) |
| Validity is computed at the instant of the question, never read from the stored `expired` status | Brief s5: `evaluateClaim` never waits for the job; one measure for `evaluateClaim`, badge data and the job (2.4) | The job's `expired` status is a record for people and events, not an input |
| Issuer derecognition is a state of the issuer, not a status written into every certificate | One write takes effect at once for every certificate of that issuer (Q6, AC 19) and is part of the validity measure; no fan-out has to finish first | Every evaluation reads the issuer's state (it is in the same statement, 4.2) |
| The manufacturer certificate is revisioned like the seller certificate, coverage inside the revision | Answers "coverage changed event, or coverage immutable per approved revision" (brief s6): both. An edit is a new pending revision reviewed by another person while the approved one stays live (ADR-0028 d7, T3) | Two revision-holding aggregates with the same shape |
| The policy is one aggregate per (Market, type) with immutable row sets | `ClaimDecision` names one policy revision; "strictest row wins" is evaluated over one row set (ADR-0012 d2) | A one-row change writes a whole revision (small: tens of rows) |

**Toss-up T1: two certificates of one type for one seller at the same time** (brief s7).

| Option | For | Against |
|---|---|---|
| **A (recommended).** At most one non-terminal certificate per (seller, type); renewal and correction are submissions of it; a new certificate is possible only after `declined` or `revoked` | One validity answer per (seller, type); the seller panel and the reviewer see one line per type; a partial unique index enforces it (Mojtaba) | A seller holding two valid certificates of one type from two issuers (two premises) can register only one. With Q5 (no scope enforced) one valid certificate already gives the badge on every Offer, so nothing is lost for selling |
| B. Several concurrent certificates per type | Mirrors multi-premises sellers | Two answers to pick from; reviewer and panel complexity; no benefit for the claim while scope is not enforced |

**Toss-up T2: which zone measures a seller certificate's expiry** (brief s7: "read per query or
stored at approval, with the constraint that a zone change never extends or revives").

| Option | For | Against |
|---|---|---|
| **A (recommended).** Both: the boundary in the seller's zone at approval is stored on the submission; each evaluation also reads the seller's current **non-provisional** zone through one fixed `sellers` read whose answer does not depend on the caller (request S-1; B1) and uses the earliest of three boundaries (see the 2026-10-08 amendment below). No zone now means "not allowed" | Exact, and a zone change can only bring the boundary forward (never extends, never revives); "no seller zone means not allowed" (brief s5, AC 4) holds literally; no event from `sellers` is needed | One `sellers` facade call per `evaluateClaims` batch (at most 100 seller ids, one read-only unit there) |
| B. Store at approval only; re-compute from a `sellers` zone event | No call in the hot path | `sellers` publishes no zone event today (SL 7.4; an admin correction is audited only); a window exists between a change and its delivery; "no zone" is not observable |

**Ruling (Ali B1 = Hassan M4, 2026-10-07):** A, with the zone source of the claim path independent of
the caller: only the non-provisional zone, through one fixed read (S-1, `approvedSellerZones`), never `sellerSummaries`
under the caller's context (whose answer differs by actor). The submit and approve guards (3.2) and
the job (8.6) may keep the provisional zone through `sellerSummaries`. ADR-0028 d8 records it.

**Amendment (2026-10-08, seller-chosen zone; Hassan guardrail 3, Ali; sellers mini-review of spike 3):**
the seller now chooses the zone from a per-region list, so the zone the seller picked can differ from
the zone the address implies (a Sydney address with `Australia/Broken_Hill`, 30 minutes behind).
An override must never extend a certificate. The fixed read therefore returns both zones,
`{ zone, addressZone }` (the chosen zone of the approved revision and the zone the approved address
gives, kept in a clear column; the address itself is never decrypted for this; `addressZone` is derived by the server from the approved address only, is never accepted from a client or an admin, and a `zone-change` revision never changes it), and the seller
boundary is the **earliest of three**: the boundary stored at approval (in the zone read at approval,
3.2, provisional allowed), the boundary in the current chosen zone, and the boundary in the current address zone. A
missing `zone` or `addressZone`, or one that Temporal cannot resolve, is "no zone" (`seller-zone-missing`). A chosen zone can only bring the boundary forward: a certificate is never valid past the earlier of the stored boundary and the address-zone boundary, so switching zone cannot gain time. The stored boundary
stays one instant per submission, so the data design is unchanged. Residual risk (Ali): the stored boundary uses the chosen zone at approval, not the earlier of the two zones; only a reviewed address change could exploit that, and the evaluation-time address zone covers it. This is a change to the fixed
contract and merges before any seller-chosen zone can reach an approved revision (before `sellers`
slice 2).

**Toss-up T3: an edit of the coverage of an approved manufacturer certificate** (brief s5: "an edit
of coverage after approval returns to review").

| Option | For | Against |
|---|---|---|
| **A (recommended).** The edit is a new pending revision; the approved revision with its coverage stays live until another person approves the new one; then `product-certification-coverage-changed.v1`. To stop coverage at once, an admin suspends the certificate | Same V1 shape as product content (ADR-0009 d3); widening coverage never takes effect without the second person; `ClaimDecision` always names an approved revision | Narrowing coverage is not immediate unless the admin also suspends |
| B. Any coverage edit moves the whole certificate back to `in-review` (no manufacturer basis until re-approved) | Strict and simple | Every Offer on every covered product loses the badge for a correction of one product id |

**Toss-up T4: `applies_to` and `PLATFORM_AUDIT`** (brief s3, s8 item 15). **Recommended:** neither is
modelled. ADR-0012 replaced the product-level certificate that `applies_to=PRODUCT` stood for with
the claim basis and the policy; `PLATFORM_AUDIT` has no behaviour in the documents. The
`verificationMode` enum has two values; adding one is a code change with its own review, and the
mode of a type code never changes (H1). Alternative: keep both as inert fields, which invites code
to branch on them. Feature file 08 s2 is corrected in a product-track PR (20). **Ruling
(2026-10-07):** accepted; verification mode stays two values.

### 2.4 The one validity measure (brief s5; used by `evaluateClaim`, badge data and the job)
```ts
// domain/validity.ts — pure; time comes in as an argument from Clock (ADR-0005 decision 5)
function sellerCertificateValidAt(
  cert: SellerCertificationView, // status, approved submission, its type revision, issuer state
  sellerZones: { zone: TimeZoneId; addressZone: TimeZoneId } | null, // non-provisional, from sellers' fixed read in this request (T2, B1; amended 2026-10-08)
  at: Temporal.Instant,
): Validity; // { valid: true, submissionId, expiresAt? } | { valid: false, reason }
function productCertificateValidAt(cert: ProductCertificationView, marketZone: TimeZoneId, at: Temporal.Instant): Validity;
```
| # | Rule |
|---|---|
| 1 | Valid only if: status is `approved` (not `revoked`, `suspended`, `declined`); an approved submission or revision exists; its issuer is not `derecognised` (Q6); and, when the submission's type revision has `requiresExpiry`, `at` is before the expiry boundary |
| 2 | Seller boundary: the start of the day after the expiry date (00:00 local, DST-safe with Temporal's start of day) in the seller's zone (ADR-0005 decision 3, CERT-15); the earliest of the boundary stored at approval, the boundary in the current chosen zone and the boundary in the current address zone, both read the same way for every caller (T2, B1; amended 2026-10-08, so a chosen zone can only bring the boundary forward). No current chosen zone or no current address zone: `{ valid: false, reason: 'seller-zone-missing' }` |
| 3 | Manufacturer boundary: the same rule in the Market's `defaultTimezone` (ADR-0028 d8), one instant for every Offer. The boundary computed at approval is stored; evaluation takes the earlier of it and the boundary in the current configured zone |
| 4 | Status `expired`, written by the job (3.1), is never read as a reason to deny or to wait for: past the boundary the answer is "no" whether or not the job ran (AC 8). It never grants either: only `approved` passes rule 1 (Hassan, PR 92) |
| 5 | A type that later drops `requiresExpiry` does not remove the expiry of a certificate approved under a revision that required it: the submission's own type revision decides (brief s5: easing a type never upgrades what was approved) |
| 6 | An issuer `closed-to-new` does not affect validity (Q6) |
| 7 | Inactive type (CERT-03): no effect on validity |

## 3. State machines

Every transition is one use case with one read-write unit (PP 3.1), time from `Clock`, one
version step and at most one event (PP 10). A transition not listed is forbidden; the tempting
ones are named.

### 3.1 Seller certificate (record status)
`draft` → `in-review` → `approved` | `changes-needed` | `declined`; `approved` → `expired` |
`revoked`; `expired` → `approved` (renewal approved); `changes-needed` → `in-review`.

| From → to | Trigger and guard | Effects | Serves |
|---|---|---|---|
| (none) → `draft` | `own-certificate.create` by the Seller Owner or Staff with the key; type is `active` in the actor's Market (CERT-03); no non-terminal certificate of this type for this seller (T1) | Record created with an empty draft | CERT-10, AC 10 |
| `draft` → (removed) | `own-certificate.delete-draft` (7.2): only a record that never had a submission. The record, its draft and its draft documents are removed and the draft objects deleted (draft bytes are encrypted and the draft bucket keeps no old versions, M7); frees the (seller, type) place of T1. No event, no audit row (nothing was ever submitted; SL 9) | — | ux.md API need 4 |
| `draft` → `in-review` | Submit (3.2 row 1) | — | CERT-10 |
| `in-review` → `approved` | Approve (3.2 row 3) | `approvedSubmissionId` = N; event `seller-certification-approved.v1` | CERT-11, AC 13 |
| `in-review` → `changes-needed` | Request changes (3.2 row 4) | Event | CERT-11, AC 13 |
| `in-review` → `declined` | Decline (3.2 row 5) | Record `declined` (terminal) only when no submission of the record was ever approved; a declined renewal leaves the record's status and approved pointer unchanged. An `expired` record whose renewal is declined stays `expired` (same rule). Event | CERT-11, AC 13 |
| `in-review` → `draft` | The only pending submission is withdrawn (3.2 row 2) and none was ever approved | — | AC 14 |
| `changes-needed` → `in-review` | Resubmission | — | AC 15 |
| `approved` → `approved` | A renewal or a correction (resubmission) is approved: the pointer moves, the old submission is `superseded` | Event `seller-certification-approved.v1` with `kind` | Brief s4 c 3, AC 15 |
| `approved` → `expired` | Job (8.6): the boundary of 2.4 rule 2 has passed and no later submission is approved. System actor | Event `seller-certification-expired.v1`; audit row with the system actor (AC 9). A pending renewal stays pending | CERT-15, AC 9 |
| `expired` → `approved` | A renewal is approved (it is not itself already expired; 3.2 row 3 guard) | Event | Brief s4 table |
| `approved` or `expired` → `revoked` | `seller-certificate.revoke` with a reason (CERT-16); a pending submission is withdrawn in the same unit (cause `revoked`) | Terminal; event `seller-certification-revoked.v1`; mail; audit | CERT-16, AC 16 |

Forbidden: approval of anything but the named pending submission (AC 14); a transition out of
`declined` or `revoked` (brief s7: add a new certificate instead); an admin use case that creates,
edits or submits a seller's draft (brief s5); a change by the seller's approval or suspension
(CERT-12, AC 12); a status from the request body (AC 17). A type's later `inactive` status changes
nothing here except creation (CERT-03; renewal of an existing certificate stays possible, 19.2
item 4).

### 3.2 Submission: `pending` → `approved` | `changes-requested` | `declined` | `withdrawn` | `superseded`
| # | From → to | Trigger and guard | Effects |
|---|---|---|---|
| 1 | (draft) → `pending` | `own-certificate.submit` (Seller Owner or Staff with the key; refused in acting-as, 7.2). Guards: no pending submission; the draft is complete for the type revision in force (issuer from the registry when required, number, dates, at least one document when required, the tick for `SELF_DECLARATION`); every document `clean` (3.8), owned by this seller and of purpose `seller-certificate` (L2; `save-draft` checks the same); the issuer is `active` and of the same type and Market; the expiry date's boundary in the seller's current zone is after now (no already-expired certificate; brief s7, AC 11); the seller has a zone (provisional allowed here, 8.5); at most the submissions of 7.5. Kind: `initial`, `resubmission` (after `changes-requested`) or `renewal` (the record is `approved` or `expired`) | Content copied immutable, documents promoted to locked storage (9.2), `contentHash`; event `seller-certification-submitted.v1`; for `SELF_DECLARATION` with `autoApproveSelfDeclaration`, the handler of 8.4 approves as the system actor (none active at launch, Q1) |
| 2 | `pending` → `withdrawn` | The seller edits a field the pending submission holds (after a warning; brief s4 table), or cancels it; or a revoke (3.1) | Leaves the queue (AC 14); cause (`edited`, `cancelled`, `revoked`) and instant kept; a reviewer with the page open gets `review.not-current-submission` ("replaced while you reviewed", brief s4 b 6); event `seller-certification-withdrawn.v1`, except for a revoke: the revoke withdraws the pending submission in its own unit and publishes only `seller-certification-revoked.v1` (one event per transition, slice 11). A future consumer of `-withdrawn.v1` must also handle `-revoked.v1` |
| 3 | `pending` → `approved` | `seller-certificate.approve`; the request names submission N and the record version. Re-checked in the same unit (brief s5, AC 14): N is the pending one; required review checks recorded (5.1), and every extra check of the submission's own type revision (`type-check-<key>`); every document `clean`; the issuer is `active` (neither `closed-to-new` nor `derecognised`); the boundary is after now in the seller's current zone (read before the unit through `sellerSummaries`, provisional allowed, 8.5); the record is not `revoked`. The seller's zone at approval is stored (T2) | Record transition of 3.1; the previous approved submission `superseded`; history row; audit |
| 4 | `pending` → `changes-requested` | Same key; a reason code from the Market list (5.1) is required, with optional text (brief s4 b 5) | Seller sees the reason and next step (AC 13) |
| 5 | `pending` → `declined` | Same key; reason required | Record `declined` (terminal) only when no submission of the record was ever approved; a declined renewal leaves the record's status and approved pointer unchanged. An `expired` record stays `expired` (same rule; Hadi, Hassan, mini-review of PR #391, 2026-10-17) |
| 6 | `approved` → `superseded` | Another submission of the record is approved | — |

Rules:
1. **Resubmission cap** (brief s7): no absolute cap; the rate limit of 7.5 applies.
2. **Renewal while approved** keeps the approved submission valid until its own boundary (brief
   s4 c 3; AC 15); there is no grace period (brief s7).
3. **Review checks** (`ReviewCheck`): code from the Market list (5.1), result `done`,
   `problem` or `not-applicable`, reviewer, instant; recorded only on the pending submission;
   re-recording adds a new row and the latest row per check code counts (M6); each row audited. The
   approval guard needs the latest row of every required check `done` or `not-applicable`.
4. **Decision attempt.** The approval reads the seller's zone through `sellers` outside the unit
   (PP 3.1 row 5), then opens one unit that re-reads the record by version. No facade call is
   inside the unit; no two-step write is needed (unlike SL 7.3).
5. **Location and scope as read** (Q5): two encrypted text fields on the submission, written by
   the reviewer, required for approval of a `THIRD_PARTY_DOCUMENT` type. Not enforced on Offers.
6. **Duplicate hint** (brief s7; Hassan C3): the review page flags when the same certificate number
   or the same document bytes appear on another seller's certificate in the same Market (keyed
   index, 10.2). A hint for the reviewer only; never a refusal. The seller never sees it, not even a
   count. A reviewer with `seller-certificate.review` in that Market sees per match the kind
   (number or file), the other seller's public store name (`sellerSummaries`) and a link to that
   certificate's review page; the link is checked against the reviewer's own access when opened, and
   opening it is recorded like a document view (audit `certification.review-page.viewed` with the
   reason `duplicate-hint`). No legal name or business details appear unless the reviewer opens that
   page. The hint is never an input of AIS-02 or AIA-01 (13).
7. **Issuer confirmation** (Q7; brief s7 with Hassan's G1 conditions). Recorded only by a reviewer
   with `seller-certificate.review`, on one submission, pending or approved: the channel used,
   chosen from the issuer's **registered** contact channels (never typed in, never one the seller
   gave), the date, the reviewer, an encrypted reference to the confirmation itself, and two
   required ticks: "confirms this certificate number" and "confirms this holder". Both ticks make
   the submission `verifiedWithIssuer`. A confirmation recorded after approval sets the flag from
   then on (event `seller-certification-issuer-confirmed.v1` so `catalog` refreshes its display
   copy). A renewal or new submission starts without the flag. No seller-side use case and no AI
   output can write it; it never changes "allowed" (AC 23). Audited (AC 22).
8. **Append-only** (M6): submissions, decisions, status history, review checks and issuer
   confirmations are never updated or deleted; a database grant and a trigger refuse `UPDATE` and
   `DELETE` on them (Mojtaba, 16.1). A submission's status is therefore its latest decision row; the
   record root, updated under its version, holds the pointers (`approvedSubmissionId`, the pending
   submission).

### 3.3 What the seller sees (computed; brief s4 table)
Record status × pending submission × validity (2.4) × issuer state. Codes are API codes; words are
Reza's with ux-copy.

| Code | When |
|---|---|
| `draft` | Record `draft`, no pending submission |
| `draft-issuer-not-listed` | `draft` with an open `IssuerRequest` for this type |
| `awaiting-review` | Pending `initial` or `resubmission` |
| `changes-needed` | Record `changes-needed` |
| `declined` | Record `declined` |
| `approved` | Valid, no pending submission, not within 30 days of the boundary |
| `approved-expiring` | Valid, within the first warning threshold; carries `submitBy` (5.1) |
| `approved-renewal-pending` / `approved-renewal-changes-needed` | Valid with a pending or changes-requested renewal |
| `expired` / `expired-renewal-pending` | Invalid past the boundary (whether or not the job ran), without or with a pending renewal |
| `revoked` | Record `revoked` |
| `issuer-not-recognised` | Approved but the issuer is `derecognised` (Q6: tell the seller why and what to do) |

Next to it the seller's own access state from `identity` (two separate statuses, CERT-12), and
after approval the list of active types without a valid certificate (brief s4 a 7). "Type
deactivated" is not a status (brief s4).

### 3.4 Manufacturer certificate (ADR-0012 d3, as amended by ADR-0028 d7)
Record: `draft` → `in-review` → `approved` | `rejected`; `approved` → `suspended` | `revoked` |
`expired`; `suspended` → `approved` (re-review); `expired` → `approved` (renewal).
Revision: `pending` → `approved` | `rejected` | `withdrawn` | `superseded`.

| From → to | Trigger and guard | Effects |
|---|---|---|
| (none) → `draft`, draft edits | `product-certificate.edit` (admin; brief s4 e 1). Coverage ids validated through `CatalogReferences` (8.2): every product and variant exists in the Market; each covered product is recorded with its current published revision id (M3). Each editing admin is recorded on the draft | — |
| `draft` → `in-review` | Same key; completeness as for a seller submission; documents `clean`; issuer `active` | Revision N `pending` |
| `in-review` → `approved` (and revision `pending` → `approved`) | `product-certificate.approve`, naming revision N; the actor is not the author nor any admin who edited the record, a file or the coverage of N (Q3, AC 20); issuer `active`; boundary in the Market zone after now; documents `clean` | Boundary stored; event `product-certification-approved.v1` |
| `in-review` → `rejected` | Same key, reason required | Terminal |
| `approved` → `approved` (coverage or renewal revision approved) | As above for revision N+1 (T3) | Old revision `superseded`; event `product-certification-coverage-changed.v1` when coverage differs, otherwise `-approved.v1` (renewal) |
| `approved` → `suspended` | `product-certificate.revoke` (admin, reason), or the system actor through `productMaterialContentChanged` (8.1; ADR-0012 d3, CERT-45). CERT-31's report threshold does not exist before Phase 7 (brief s3) | Event `product-certification-suspended.v1` |
| `suspended` → `approved` | Re-review: `product-certificate.approve` by a person who neither created nor edited the current revision | Event `-approved.v1` |
| `approved` or `suspended` → `revoked` | `product-certificate.revoke`, reason | Terminal; event |
| `approved` → `expired` | Job: boundary passed (2.4 rule 3) | Event `-expired.v1` |

A covered product that later gets a new published revision is no longer covered by this revision (4.2
step 6 answers `not-covered`) until an admin records a coverage revision for the new product
revision and another person approves it (M3).

Until the halal authority and legal approve (ADR-0012 status; Q2) no policy row allows
`SELLER_OR_MANUFACTURER` in AU, so an approved manufacturer certificate gives no claim there (brief
s4 e 5). Until the second person exists, no AU manufacturer certificate can be approved (Q3).

### 3.5 Issuer: `proposed` → `active` → `closed-to-new` | `derecognised`
| From → to | Trigger and guard | Effects |
|---|---|---|
| (none) → `proposed` | `issuer.edit`, or seed | Not selectable |
| `proposed` → `active` | `issuer.edit` with an expert-approval reference (brief s5) | Selectable in forms of its type and Market |
| `active` → `closed-to-new` | `issuer.edit` (Q6 form 1) | No new submission or approval names it; approved certificates stay valid until their own boundary (AC 19). Pending submissions naming it cannot be approved; the reviewer requests changes or declines (19.2 item 3). Event `issuer-deactivated.v1` (`form: closed-to-new`) |
| `active` or `closed-to-new` → `derecognised` | `issuer.edit`, a confirmation that names the number of affected approved certificates (brief s12) | Every certificate of this issuer, seller and manufacturer, is invalid from that instant (2.4 rule 1); event `issuer-deactivated.v1` (`form: derecognised`); the own handler mails each affected seller (12). Terminal |
| `closed-to-new` → `active` | `issuer.edit` with a new expert reference, then approved by a second admin with `issuer.edit` who is not the requester (19.2 item 2; H1); until then the issuer stays `closed-to-new` | Audit rows `certification.issuer.reactivation-requested` and `.reactivation-approved` |

Forbidden: delete; any change from another Market; an issuer of another type on a certificate.

### 3.6 Certification type
`active` ⇄ `inactive` by `type.edit` (CERT-03; events `certification-type-deactivated.v1`,
`-activated.v1`). A content save is a new revision. A revision that does not relax is published in
the same unit; a relaxing revision is written `pending` at the save and published only on the second
admin's approval (below; Q-C10). The event is written when the revision is published
(`certification-type-revised.v1` carrying
`claimTermsChanged: boolean`, so `catalog` re-scans product text when the vocabulary grows; catalog
Q6). Activation of a type for sellers (Kosher, Vegan; Q1) is this transition, not a deploy.

`verificationMode` never changes for a type code (H1). A revision that relaxes a type setting
(`autoApproveSelfDeclaration` to true; `requiresDocument`, `requiresIssuerRegistry` or
`requiresExpiry` to false; `defaultBasis` from `NOT_APPLICABLE` to `SELLER_REQUIRED`), or that removes
a claim term in any locale or drops a locale (Hassan C2: a smaller vocabulary lets claim text through
4.6), is saved `pending` and published only when a second admin with `type.edit`, not its author, approves it
(the rule of Q3 and AC 20); audit rows `certification.type.relaxation-requested` and
`.relaxation-approved`. A revision that only tightens, adds terms or changes other texts is published
at once. Reactivation of an `inactive` type (`inactive` → `active`) needs the same second admin (H1).
**Exception (owner decision 24 Dec 2026):** while the Market's rule "New certificate types need a second
admin" is off (default on), the proposer may approve their own `type-creation` or `type-reactivation`
proposal, and no other subject, with a reason and a two-step code given for that one proposal.
`requiresExpiry` and `defaultBasis` count as relaxations by 19.2 item 11 (closed): they cannot ease
an approved certificate (2.4 rule 5) but they ease new ones.

### 3.7 Claim basis policy
A save by `claim-policy.edit` creates revision N+1. A revision that only tightens is published in the
same unit; event `claim-policy-changed.v1` (ADR-0012 d6). A revision that relaxes (any row whose
basis becomes less strict, for example to `SELLER_OR_MANUFACTURER`; any removed row that is not
`SELLER_OR_MANUFACTURER`; and any **added** row whose basis is less strict than the type's default,
for example a new `SELLER_OR_MANUFACTURER` row (Hassan C1; tests on AU and ZZ)) is saved `pending` and published, with the event, only when a second admin
with `claim-policy.edit`, not its author, approves it (H1; the rule of Q3 and AC 20); audit rows
`certification.claim-policy.relaxation-requested` and `.relaxation-approved`. Rows on a platform
category are validated through `CatalogReferences`; `SELLER_OR_MANUFACTURER` is refused on a
handling selector (M1). The save dialog's warning about affected Offers (ux.md CA8) only warns; no
acknowledgement blocks the save (Hadi, 2026-10-07). The admin may give an optional change reason:
plain text, at most 500 characters, admin-written, holding no seller data, rendered inert (Hadi's
ruling). The same optional reason applies to type revisions and to issuer and type reactivations
(Q-C9). **Where it lives (Ali, 2026-10-08, `platform-audit.md` Q3):** on the revision only (for a
reactivation, on its relaxation proposal, 7.6), never in an audit row. The audit row carries the
revision or proposal id and `reasonGiven` (boolean), so `certification` audit rows hold no free
text at all. The reason is still captured, stored and shown in the policy history; only where it
is stored changed. **Erasure residual (Hassan L5), decided 2026-10-08 by the owner:** the revision is insert-only
(data design CE3), so the reason is stored as a ciphertext under its own key: one subject per reason,
the id of the row that holds it (the type revision, policy revision or reactivation proposal), created
and used through `SubjectKeyService` in the save's unit and only when a reason is given (data design
CE8). The platform subject is not used, because its key is never destroyed. A deferred use case
`change-reason.erase` destroys that key and writes an audit row; it is built when a privacy request
names text in a reason or seller data is found in one (ADR-0015 trigger). A destroyed reason shows an
"erased" placeholder in the history. Only `subject-key.destroyed` maps to the erased placeholder; a wrapper failure or a bad tag throws
(PF 4). The reason, in plaintext or ciphertext, never goes into an event, the outbox, a log, an error
or model input, and no AI tool or capability reads it (R2, R9). The input shows a hint not to include
personal data (Reza).
Owner: Mohammad, Mojtaba (data), Hassan reviews.

**Retired categories** (B2; ADR-0028 d5 and d9). `catalog`'s move, merge and archive of a platform
category first call `assertCategoriesRetirable` (8.1). It refuses (`category.referenced-by-policy`,
with the type codes) while a row of the published or a pending revision names one of the ids with
basis `NOT_APPLICABLE` or `SELLER_REQUIRED`, because such a row stops matching once the category is
gone and its lapse could relax the result. An admin moves or removes those rows first (a policy
revision, relaxation rule included). A `SELLER_OR_MANUFACTURER` row only gets stricter on lapse
(the next result is a stricter row or the default); it does not block and stays flagged on the
policy page. The module never rewrites a row by itself. Backstop for the race between the check and
`catalog`'s commit: `catalog`'s handler of its own retirement event calls `platformCategoriesRetired`
(8.1), which flags any row on a retired id and alerts the admins when a flagged row is not
`SELLER_OR_MANUFACTURER`.

### 3.8 Uploaded document: `received` → `scanning` → `clean` | `refused`
| From → to | Trigger | Effects |
|---|---|---|
| (none) → `received` | Upload through the API (9.3 limits); bytes to the draft area | Event `document-received.v1` (internal) |
| `received` → `scanning` → `clean` or `refused` | Own handler (system actor): type inspection, malware scan, PDF and image checks in the sandbox, previews rendered (9.3) | `refused` carries a code (`file.type-not-allowed`, `file.encrypted-pdf`, `file.active-content`, `file.malware`, `file.scan-failed`, `file.too-large`, `file.too-many-pages`); a scanner failure is `refused` (brief s5) |
| `clean` → (promoted) | Submission (3.2 row 1): copied to locked storage under its content key | Draft object deleted |

## 4. `evaluateClaim`, `ClaimDecision`, badge data and claim text

### 4.1 The contract (ADR-0012 d5 as amended by ADR-0028 d1 and d2)
```ts
// contracts/certification.facade.ts
interface ClaimQuery {
  readonly sellerId: Id<'Seller'>;            // the Offer's owner, from the stored Offer (never the actor)
  readonly productId: Id<'Product'>;
  readonly productRevisionId: Id<'ProductRevision'>; // the published product revision the Offer sells (M3)
  readonly variantId: Id<'Variant'> | null;   // catalog asks once per variant on sale
  readonly typeCode: CertificationTypeCode;
  readonly handling: 'SEALED_ORIGINAL' | 'REPACKED' | 'PREPARED' | 'FRESH';
  readonly attestationRecorded: boolean;       // OFR-08 attestation on this Offer
  readonly platformCategoryPaths: readonly (readonly Id<'Category'>[])[]; // every path, root first, of every
                                               // platform category of the published revision; never a seller shelf
}
interface ClaimDecision {
  readonly allowed: boolean;
  readonly basis: 'SELLER' | 'MANUFACTURER' | null;
  readonly reason: ClaimReason;               // closed enum (4.2); 'allowed' when allowed
  readonly certificate: {                      // null when not allowed
    readonly kind: 'seller' | 'manufacturer';
    readonly certificateId: Id;               // SellerCertification or ProductCertification
    readonly versionId: Id;                   // submission or revision id: the "version" of ADR-0012 d8
    readonly issuerId: Id | null;
    readonly typeRevisionId: Id;
    readonly validUntil: Temporal.Instant | null;
  } | null;
  readonly policyRevisionId: Id | null;       // null = the type's default applied
  readonly badge: BadgeData | null;           // 4.5; present only when allowed
  readonly inputs: ClaimQuery | null;         // echoed, normalised (ADR-0028 d2); null only for `input-invalid`
  readonly evaluatedAt: Temporal.Instant;
}
evaluateClaims(ctx: CallContext, queries: readonly ClaimQuery[]): Promise<readonly ClaimDecision[]>; // 1..100
```
One facade method, one use-case pair (7.4), one domain function `ClaimRule.decide` in `domain/`.
"Which types can this seller claim for this Offer" (CERT-20) is `evaluateClaims` with one query per
type of the Market (`certificationTypes`, 8.1), not a second implementation. Nothing else in any
module computes CERT-21.

### 4.2 Algorithm (domain service `ClaimRule.decide`, pure)
The application layer loads, then calls the pure rule with `Clock.now()`:

| Step | Load (outside any write; one read-only unit, ADR-0025) | Rule |
|---|---|---|
| 0 | Validate the batch shape (1 to 100; ids parse; enum values); `marketId` from the context only | Any malformed query is `{ allowed: false, reason: 'input-invalid' }`; the other queries still answer |
| 1 | Seller zones: `sellers.approvedSellerZones`, the fixed, caller-independent read of approved, non-provisional zones, `{ zone, addressZone }` per seller (request S-1; `sellers` domain design 7.1a), distinct seller ids (T2, B1). Never `sellerSummaries` under the caller's context. Only ids of queries that passed step 0 are passed; when no seller-basis query remains, no call is made. A refusal is thrown and fails the batch closed (rule 1) | Missing seller, `zone: null`, `addressZone: null` or a zone Temporal cannot resolve (or a key missing from the answer): `seller-zone-missing` for the seller basis. An unexpected key in the answer is a fault: the batch is `unavailable` |
| 2 | **One statement** for the seller basis: per (seller, type) the non-terminal certificate, its approved submission, the submission's type revision, the issuer's state | — |
| 3 | **One statement** for the type and policy: the type's published revision (default basis, mode), the published policy rows matching any category id in the paths or the handling | Unknown type: `type-unknown`. Resolve the basis requirement: the strictest of **all** matching rows, every category id of every path and the handling row together (M1); the type's default when none match. Strictness: `NOT_APPLICABLE` > `SELLER_REQUIRED` > `SELLER_OR_MANUFACTURER`. A handling row is never `SELLER_OR_MANUFACTURER` (2.1), so handling can only tighten. See 19.2 item 12 on the type default |
| 4 | — | `NOT_APPLICABLE`: deny both bases (`policy-not-applicable`; AC 4) |
| 5 | — | Seller basis: valid by 2.4 → allow, basis `SELLER`. Both bases holding returns `SELLER` (ADR-0012 d7; AC 6) |
| 6 | **One statement**, only for queries still undecided and when step 3 resolved `SELLER_OR_MANUFACTURER`: approved, unsuspended manufacturer certificates of the type whose approved revision covers the query: an entry for the product with the same `productRevisionId` (M3), either for the whole product or narrowed to variants including `variantId`; a narrowed entry never matches `variantId = null` (L1); and their issuers | Manufacturer basis only if: mode is not `SELF_DECLARATION` (CERT-40); handling is `SEALED_ORIGINAL` (else `handling-requires-seller`); attestation recorded (else `attestation-missing`); a covering certificate valid by 2.4 rule 3 (else `not-covered`; a product revision mismatch is `not-covered` too, M3). Several covering: the one with the latest boundary |
| 7 | — | Otherwise `no-valid-seller-certificate` |

Rules:
1. **Fail closed.** Any exception, timeout or unreadable row turns every query of the batch into
   `{ allowed: false, reason: 'unavailable' }`; nothing is cached (brief s5, AC 4). The use case
   never throws to the caller for a domain reason.
2. **One snapshot per basis.** Under READ COMMITTED each statement has its own snapshot (ADR-0025
   context), so each basis is decided from one statement and no security decision combines facts
   read by two statements (PP 3.1 row 9). Mojtaba writes the three statements (16.1). One
   named exception: the seller zone of step 1 comes from a separate `sellers` read. It is safe
   because both current zones (`zone`, `addressZone`) come from one `approvedSellerZones` read and
   T2 takes the earliest of three boundaries (stored at approval, chosen zone, address zone), so a
   stale answer can never move a boundary later than the stored one; the staleness lasts at most the gap between the two reads of one request (Hassan
   L10, `sellers` mini-review 19).
3. **No model** on this path (ADR-0019 decision 10; AC 25). The files of this path are not on the
   `platform/ai` allow-list.
4. **No actor input.** The actor never contributes a seller, a Market or a status; the use case
   ignores the actor entirely (7.4).
5. **Performance.** Three statements plus one `sellers` call per batch; no per-query round trip.
   Proposal: P95 under 30 ms for a batch of 10 on the staging data set, measured with Mojtaba
   (brief s9; the request budget of technical-spec s3.2 is 200 ms).

### 4.3 How `ClaimDecision` may be used (ADR-0028 d2 to d4)
| Rule | Where it is enforced |
|---|---|
| Valid only in the request that asked; never stored as an authorisation, re-presented, or accepted from a client or an Import file | `certification` has no use case that takes a decision, basis, certificate id or tag status as input (AC 24); `catalog` and `ordering` the same (their briefs) |
| The Offer accepts a decision only if `inputs` equal the state being saved, in its write unit, under the Offer's version | `catalog`'s Offer aggregate (ADR-0028 d2); a lost race asks again |
| The stored tag and every copy only restrict | `catalog` (ADR-0028 d3) |
| Purchase asks again in the same request | `ordering` (ADR-0028 d4) |

### 4.4 The three moments (brief s4 f, s5)
At write (`catalog` asks in its use case, outside its unit), continuously (each event of 8.3 is a
trigger; `catalog` asks again in idempotent batches, and runs the daily reconciliation; ADR-0028 d6
and d10), at purchase (`ordering` asks in the same request). Every entry path of ADR-0028 d5 reaches
`evaluateClaims`; Hassan reviews each one.

**CERT-23 filter** (Hadi, 2026-10-07): selecting several types means AND across types; inside one
type the seller and manufacturer bases are OR (CERT-46). The filter is `catalog`'s and search's,
built from tag copies that `evaluateClaims` produced; nothing in this module changes.

**After a certificate expires** (CERT-15; for Reza's FL4 step 3). From the boundary instant
`evaluateClaims` answers "not allowed" for that basis, whether or not the job ran (2.4 rule 4).
`ordering` asks again at purchase, so the Offer cannot be bought with the claim from that instant
(ADR-0028 d4). On `seller-certification-expired.v1` (or the daily reconciliation) `catalog` asks
again; a tag with no other valid basis (for example a manufacturer basis, ADR-0012) is **suspended,
not deleted**, and the Offer goes **off sale, not deleted**: it stays in the seller's list with its
tag shown as suspended and cannot be bought until a valid basis exists again (CERT-15; catalog brief
s1). When a renewal is approved (`seller-certification-approved.v1`, kind `renewal`), `catalog` asks
again and the tag and the Offer come back without seller action. Whether an off-sale Offer remains
visible to customers is the storefront's (Phase 6) and `catalog`'s G2, not this module's.

### 4.5 Badge data (CERT-24, CERT-44; AC 23)
Built inside the same use case from the decision it just made; there is no method that builds badge
data from a decision passed in.

```ts
interface BadgeData {
  readonly typeCode: CertificationTypeCode;
  readonly typeRevisionId: Id;            // the revision the certificate was approved under: its texts
  readonly basis: 'SELLER' | 'MANUFACTURER';
  readonly sellerClaim: boolean;          // true for SELF_DECLARATION ("seller claim")
  readonly issuer: { id: Id; displayName: string } | null; // public registry name
  readonly validUntilLocalDate: Temporal.PlainDate | null; // the expiry date as written, with
  readonly validUntilZone: TimeZoneId | null;              // the zone that gave the earliest boundary (ADR-0005; 2.4 rule 2)
  readonly verifiedWithIssuer: boolean;   // from the submission or revision the decision names; never for sellerClaim
  readonly reviewedByPlatform: true;      // "the platform reviewed the document" (Q7)
}
```
Never in it: the certificate number, the holder's name, the document, the reviewer, the scope text.
The store name on the badge is the public store name from `sellers` (brief s5), joined by the
storefront, not here. Badge texts come from the type revision named, so easing a type never
upgrades an approved badge. For the manufacturer basis the same flag rule applies to the revision.

Implementation notes (slice 10, 2026-10-17): built by `domain/badge.ts` (`sellerBadge`, called only
from `ClaimRule.decide`), whose `BADGE_FIELDS` is the allow-list a spec pins. The facts come from S1
of the data design 7.3 (`verification_mode`, `issuer_name`, `verified_with_issuer`). `sellerClaim` is
true unless the mode is exactly `THIRD_PARTY_DOCUMENT` (an unknown mode gets the weaker badge);
`issuer` is shown only when both id and registry name are known; `validUntilLocalDate` and
`validUntilZone` are set exactly when `certificate.validUntil` is. When two zones give the same
boundary, the zone named is the first of chosen zone, address zone, zone at approval (today's zone
before the stored one). `reviewedByPlatform` is always `true` because no automatic approval exists
yet: S1 reads the decision's `actor_kind` and the reader refuses (batch `unavailable`) an approved
decision not made by `admin`; the self-declaration auto-approval of CERT-11 must derive
`reviewedByPlatform` from that field. `verifiedWithIssuer` also needs the issuer shown.

### 4.6 Claim terms, the matcher and the claim guard port (ADR-0019 R1, decision 12; CERT-01)
- **Shape.** Per type revision and locale: a list of terms written by people (R10), each a phrase of
  one or more tokens, in the script of the locale. No regular expressions from admins.
- **One matcher** (`domain/claim-text-matcher.ts`, pure): normalise (Unicode NFKC, case fold,
  strip default-ignorable and bidi characters, UTS #39 confusable skeleton) then match phrases
  token by token (tokens split on whitespace and punctuation, as SL 3.5). A **second pass** (M8)
  runs over the normalised text with separators (whitespace, punctuation, joiners) removed and a
  fixed digit-to-letter map applied (for example `0`→`o`, `1`→`l`, `3`→`e`, `4`→`a`, `5`→`s`;
  the map is Hassan's, in the test corpus), so "h-a-l-a-l" and "ha1al" match. The vocabulary is
  every type of the Market, active or inactive (brief s7 team proposal, Q1), from published
  revisions, with the terms of **every** locale of the Market applied to every text whatever its
  declared locale (M8). Hassan sets the normalisation and the corpus; the separator, digit and
  cross-locale cases are slice 2 tests.
- **Script of terms (amendment 2026-10-14; owner approved term list; Mohammad + Hassan mini-review).** A locale's term list groups terms for administration only; a term may be in any script, not only the script of the locale, because the vocabulary of every locale of the Market is applied to every text (M8). A Market lists, under one of its supported locales, the terms of other languages its sellers and buyers commonly use for a claim (for AU: Arabic «حلال» under en-AU), without adding that language as a supported locale. Validation applies the same rules to every script (plain text, matchable, compact length ≥ 3); there is no script check. Normalisation for Arabic-script terms folds tatweel, harakat including dagger alef (U+0670, folded to alef, not removed), presentation forms, joiners and bidi marks, and Arabic and Persian letter variants. The corpus holds Arabic positive cases, Arabic negatives, and the accepted false positives of the second pass (a word followed by one starting with the article «ال»), which fail closed.
- **Confusable table (issue #133, 2026-10-16; Hassan's review of PR #378).** After NFKC the skeleton runs in rounds until it settles: the full UTS #39 `confusables.txt` (version 17.0.0, generated into `domain/generated/uts39-confusables.ts` by `apps/api/scripts/generate-confusables.mjs`, SHA-256 pinned, Unicode License v3) on the case-preserved text, a letter and its other case sharing one row (the one whose prototype is ASCII when either is) so a case edit never changes a skeleton; then NFKC, the capital-I rule, case fold, marks and ignorables removed, the curated table of `claim-text-data.ts` (which wins where it has a row) and digits as ASCII. ASCII and the Arabic script are left out of UTS (UTS maps `!` and `%` to letters, `0` to `O`, `m` to `rn`, alef to `l`), except that an Arabic letter between Latin letters, with no Arabic letter beside it, is read as its Latin look-alike. Every text is read twice, non-ASCII digits as numbers and as the letters they look like (٥ as o), and a match in either reading counts. Exhaustive specs pin idempotence for every code point and that every UTS look-alike of an ASCII letter or digit reaches it, with a short documented exception list. Changing the table changes match results without a vocabulary revision: existing content is re-checked at deploy.
- **Three consumers, one implementation:**

| Consumer | Through | Rule |
|---|---|---|
| `platform/ai` claim guard (R1, defence in depth) | Port `ClaimGuard` **declared in `platform/ai`** (part 1), implemented in `certification/infrastructure`, bound in the composition root | Named exception (7.4): `check(market, texts)` with a `MarketContext` only; reads published type revisions in a read-only unit; an error is "claim found" (fail closed) |
| `catalog`'s server-side refusal of claim text (the control, catalog brief s5) | Facade `matchClaimTerms(ctx, texts)` | Anonymous and system pair (7.4); returns per text the matched type codes and token spans; no other data. If the call fails, `catalog` refuses the save (fail closed, M8; request C-1) |
| `sellers`' slug and store-name check (SL 3.5) | The same `ClaimGuard` port, read by `sellers` (request S-2) | Until then `sellers`' checked-in data file stays |

## 5. Market-specific behaviour, behind configuration

No type code, issuer, Market code or country name appears in core code (ADR-0001 decision 5,
ADR-0008 decision 6); types and issuers are data and are named only in seeds and tests (brief s5).

### 5.1 The `certification` section of `config/markets/<code>.json`
| Field | AU (launch) | ZZ (test fixture) | Used by |
|---|---|---|---|
| `reviewChecks` | Codes and keys: holder name against business names, location and scope, issuer, dates, signs of tampering, legibility and language, issuer enquiry (optional); which are required (brief s4 b 3). Final texts: Reza with ux-copy; reviewer procedure document (`operations:process-doc`) | A shorter list | 3.2 rule 3 |
| `reasons` | Codes, each naming its check and next-step key (brief s7) | Its own | 3.2 rows 4 and 5, revoke |
| `warningThresholdsDays` | [30, 14, 1] (CERT-14); distinct whole days, each 1 to 366. A type revision's own reminder days replace them for its seller certificates (certificate structure PR 1.1b) | Same | 8.6 |
| `renewalSubmitByDays` | Proposal 7 days before the expiry date (brief s4 c 2 "date by which to submit"); Hadi sets; whole days, 0 to 366 | 2 | 3.3, mails |
| `fileLimits` | Set at G2 (2026-10-07): 10 MiB per file, 10 files per submission, 20 pages per PDF, 40 megapixels per image, 200 MiB of draft files per seller | Small | 9.3 |
| `retention` | Waits for counsel (owner question 2): submitted documents (legal retention), never-submitted drafts and their files, refused files including files refused as malware. Also the evidence lock period, applied at promotion (T6 ruling) | Short | 9.1, 9.5 |
| `defaultTimezone` | Exists (Market); used only for manufacturer expiry (ADR-0028 d8) | Another zone | 2.4 rule 3 |

`warningThresholdsDays` and `renewalSubmitByDays` live in the `certification` section of `config/markets/<code>.json` (keys `expiryWarningThresholdsDays` and `renewalSubmitByDays`; Ali ruling 2026-10-17 on ADR-0003 decision 5), checked at start-up for every hosted Market. The review checks and reasons stay in `config/certification-review/` (table-shaped data).

### 5.2 Seeds (CERT-02, CERT-04)
A versioned seed file per Market in `modules/certification/infrastructure/seed/` (exempt from the
literal check by exact path, as SL 4), applied by a `system` use case at deploy per hosted Market
(the identity role-seed pattern, ID 5.6): it creates missing types and issuers and never edits a
type revision or an issuer an admin changed. AU: Halal active (THIRD_PARTY_DOCUMENT, registry,
document, expiry, default `SELLER_REQUIRED`), Kosher and Vegan inactive (Q1); claim terms per type
from the human-written list (R10; the AU list waits for the halal authority, brief s11). AU issuers
are seeded `proposed` (no expert reference) until the owner's action of brief s11 gives one: no
real certificate can be approved before that. ZZ: a different type set (one with document and
expiry, one active `SELF_DECLARATION` with `autoApproveSelfDeclaration`, brief s6) and its own
issuers, active, so tests prove the model generic (AC 3).

**As built (2026-10-14).** `SeedCertificationTypes` (`certification.seed-certification-types`, rule
`system`) runs as the job of the same name at worker start and daily, per hosted Market. Seed files
are `config/certification-seed/AU.json` (loaded by `infrastructure/seed/file-type-seed.ts`, which refuses relaxed shapes) and `infrastructure/seed/zz.types.seed.ts`; each revision passes
`validateTypeRevision` before anything is written. It only creates a type whose code is missing and
never edits an existing one. No platform subject is seeded (it is made with the first encrypted
issuer reference). Issuers: see the next note. Seeded revisions carry the
nil UUID as `author_account_id` (the column is NOT NULL and the seed has no account). ZZ types:
`qorvane` (document, expiry, issuer registry) and `zedpure` (active `SELF_DECLARATION`, auto-approve).

**Amended 2026-12-24.** AU also seeds Organic, active, in the shape of Halal (THIRD_PARTY_DOCUMENT,
registry, document, expiry, `SELLER_REQUIRED`), with the terms `organic` and `certified organic`.

**Issuers, as built (2026-12-24).** `SeedCertificationIssuers` (`certification.seed-certification-issuers`,
rule `system`) runs in the same job, after the types and also when the types were refused. Its files
are `config/certification-issuer-seed/<MARKET>.json` (README there) and
`infrastructure/seed/zz.issuers.seed.ts`. Every issuer is written `proposed`, in ZZ too (this
replaces "its own issuers, active" above: tests that need an active issuer activate one). The id is
computed from Market, type code and the row's permanent key, so an issuer an admin renamed is
recognised; a taken id or name key is left as it is. A type that is missing or not live is skipped.
One `certification.issuer.seeded` audit row per issuer.

## 6. `ActorContext` and `MarketContext`

| Caller | Context | Where the seller id comes from |
|---|---|---|
| Seller Owner or Staff over HTTP | Authenticated actor, population `seller` | `ActorContext.sellerId` only (ID 4 rule 2; AC 17) |
| Admin over HTTP | Authenticated actor, population `admin` | The path, read with the request's Market; another Market's id is "not found", byte-identical (AC 18) |
| `catalog`, `ordering`, storefront through the facade | The caller's `CallContext` unchanged | The query (`sellerId` is the Offer's owner, guaranteed by the caller from its stored record; ADR-0028 d1) |
| Event handler, job | Envelope Market or one run per hosted Market; system actor | Payload or selected rows |
| `platform/ai` through `ClaimGuard` | `MarketContext` only | None |
| `catalog` through `CatalogReferences` (8.2) | `MarketContext` only | None |

Repositories take the `MarketContext` (PP 4). Time from `Clock`. Tests run every domain and
integration case on AU and ZZ, with the Brisbane, Sydney, Adelaide and Perth fixtures and the DST
days (ADR-0005 decision 8; AC 8).

## 7. Authorisation

### 7.1 Permission catalogue of `certification`
Declared in `modules/certification/contracts/permissions.ts`. P = protected (R11 of the identity
brief). Protected status of `type.edit` and `seller-certificate.revoke` (Hadi's proposal, brief s6)
and of `product-certificate.approve` was accepted at G2 (19.2 item 7). Default roles are a proposal for the owner's approved roles
(ID 5.6), including one new admin role (Q3).

| Key | Scope | P | Allows | Proposed default roles |
|---|---|---|---|---|
| `certification.seller-certificate.view` | platform | no | Queue and lists with clear fields only: type, status codes, dates, issuer, seller id, kind; no number, no document, no decrypted text | Onboarding and Compliance; Certification Reviewer; Viewer |
| `certification.seller-certificate.review` | platform | no | The review page (decrypts number, reason, scope; previews of documents, audited per read as VER-14), record checks, location and scope, issuer confirmation | Onboarding and Compliance; Certification Reviewer |
| `certification.seller-certificate.approve` | platform | yes | Approve, request changes, decline (brief s5 protected list) | Onboarding and Compliance; Certification Reviewer |
| `certification.seller-certificate.revoke` | platform | yes | Revoke (CERT-16) | Platform Administrator only |
| `certification.document.view` | platform | yes | Download an original document, read the full status history (VER-14); each read audited | Platform Administrator only; a Certification Reviewer receives it only through a custom role (a default role never lists a protected key, R11; slice 11) |
| `certification.type.view` / `.edit` | platform | no / yes | Types, revisions, claim terms, activation (CERT-01, CERT-03); a relaxing revision and a reactivation need a second holder (3.6) | View: every admin role; edit: Platform Administrator |
| `certification.issuer.view` / `.edit` | platform | no / yes | Registry, the two deactivation forms, answers to issuer requests (CERT-04); reactivation needs a second holder (3.5) | View: Onboarding and Compliance, Certification Reviewer; edit: Platform Administrator |
| `certification.product-certificate.view` | platform | no | Manufacturer certificates, coverage | Catalogue Moderator; Certification Reviewer |
| `certification.product-certificate.edit` | platform | yes | Record and edit a manufacturer certificate, files and coverage; suspend and revoke use `.revoke` | Platform Administrator |
| `certification.product-certificate.approve` | platform | yes | Approve, reject, reinstate, by another person (Q3) | Certification Reviewer |
| `certification.product-certificate.revoke` | platform | yes | Suspend and revoke | Platform Administrator |
| `certification.claim-policy.view` / `.edit` | platform | no / yes | Policy rows and revisions (CERT-42); a relaxing revision needs a second holder (3.7) | View: Catalogue Moderator; edit: Platform Administrator |
| `certification.own-certificate.view` | seller | no | The seller's own certificates, statuses, reasons, previews of its own documents | Store Manager; Catalogue and Stock |
| `certification.own-certificate.manage` | seller | no | Create, edit, upload, submit, withdraw, renew, issuer request, "fill from file" (AIS-02) | Store Manager |

Non-default verbs: `review`, `approve`, `revoke`, `manage`. The new admin role **Certification
Reviewer** is the account the owner's trusted second person holds (Q3: "an account that only has
certificate review permission"); its seed row goes into `identity`'s role seed (request I-3). Who in
a seller's team sees reasons (brief s7): every holder of `own-certificate.view` (reasons are about
the certificate, written for the seller).

### 7.2 Use cases and their access rules
`N` = `whenSellerNotApproved` (ID 5.2). Every use case is a `UseCase` subclass in
`modules/certification/application/use-cases/`; the CI check covers them. "Acting-as" refused: the
use case refuses when the context carries `actingAs` (SEL-08, when it exists), because an admin
never creates or submits a seller's certificate (brief s5). From slice 5, every
`own-certificate.manage` use case and `own-issuer-request.create` refuse in acting-as, and refuse
when the context cannot say whether it is acting-as (M5).

| Use case | Rule | N | Notes |
|---|---|---|---|
| `own-certificates.read`, `own-certificate.read`, `own-document.preview` | `permissions [own-certificate.view]` | allow | Own seller only; 3.3 codes; "types you cannot claim yet" |
| `own-certificate.create`, `.save-draft`, `.upload`, `.remove-upload`, `.submit`, `.withdraw` | `permissions [own-certificate.manage]` | allow | Brief s5 and AC 10: add, edit, upload, submit, view. `withdraw` is part of editing. All refused in acting-as (M5). `save-draft` and `submit` check each document's owner, purpose and `clean` state (L2) |
| `own-issuer-request.create` | same | allow | Part of "add" (brief s4 a 3); carries the files; refused in acting-as (M5) |
| `own-certificate.delete-draft` | same | allow | Only a record never submitted (3.1); refused in acting-as and when unsure (M5); deletes the draft objects (M7); counts against the draft-save limit of 7.5 |
| `own-certificate.fill-from-document` (AIS-02) | same | deny | Not in the limited allow-list (AC 10); AI is off for a new seller anyway (Q4) |
| `certification-types.read-for-seller` | `permissions [own-certificate.view]` | allow | Active types of the Market and their form settings |
| `seller-certificates.list`, `.queue` | `permissions [seller-certificate.view]` | — | Renewals first (brief s4 b 1): all pending renewals, then all other pending submissions, each oldest submission first (FIFO within the group; a proposal Hadi may change, Q-C8); filters by status and "expiring". Each row carries the store name: the use case calls `sellers.sellerSummaries` once per page (at most 100 seller ids, page size ≤ 100) at read time and returns the public store name; a seller not yet approved has none, and the row shows "not yet approved" with the seller id (the legal or trading name is only on the review page, through `reviewerBusinessDetails`). Nothing is stored here |
| `seller-certificate.review-read` | `permissions [seller-certificate.review]` | — | Decrypts; calls `sellers.reviewerBusinessDetails` (8.5); audited; `Cache-Control: no-store` |
| `seller-certificate.record-check`, `.record-scope`, `.record-issuer-confirmation` | `permissions [seller-certificate.review]` | — | Pending submission (checks, scope); confirmation also on the approved one (3.2 rule 7) |
| `seller-certificate.approve`, `.request-changes`, `.decline` | `permissions [seller-certificate.approve]` | — | Named submission and version (3.2) |
| `seller-certificate.revoke` | `permissions [seller-certificate.revoke]` | — | Reason required (AC 16) |
| `document.download`, `seller-certificate.history-read` | `permissions [document.view]` | — | Attachment only; audited per read (VER-14, AC 22) |
| `types.*` (list, read, save revision, activate, deactivate) | view / edit keys | — | Save shows the number of products whose text would become claim-bearing via `catalog` (16.2) |
| `type.approve-relaxation` | `permissions [type.edit]` | — | Actor is not the author (`review.second-admin-required`); 3.6 (H1) |
| `type.approve-creation`, `type.approve-reactivation` | `permissions [type.edit]` | — | Actor is not the author, unless the Market's rule is off: then a reason and a two-step code for this proposal; 3.6 |
| `type-approval-rule.read`, `.change` | view / edit key | — | A change spends a two-step code and is audited; 3.6 |
| `issuers.*`, `issuer-requests.list`, `.answer` | view / edit keys | — | 3.5 |
| `issuer.approve-reactivation` | `permissions [issuer.edit]` | — | Actor is not the requester; 3.5 (H1) |
| `product-certificates.*` | view / edit / approve / revoke keys | — | 3.4 |
| `claim-policy.*` | view / edit keys | — | 3.7 |
| `claim-policy.approve-relaxation` | `permissions [claim-policy.edit]` | — | Actor is not the author; 3.7 (H1) |
| `relaxation-proposals.read` (per subject), `.reject`, `.withdraw` | view key of the subject to read; edit key to reject (not the proposer) or withdraw (the proposer only) | — | Shape in 7.6 |
| `evaluate-claims`, `match-claim-terms`, `certification-types.read`, `assert-categories-retirable` (facade) | `anonymous` and `system` pairs | — | 7.4; never exposed over HTTP (L3) |
| `product-material-content-changed`, `platform-categories-retired` (facade, called by `catalog`'s handlers) | `system` | — | 8.1 |
| Handlers and jobs | `system` | — | 8.4, 8.6 |

The allow-list entries (N = allow) join the checked-in list of PF 6.2 row 5 in their slices; that
is the identity mini-review of board 13 item 4 (request I-1), and Hassan reviews each entry.

### 7.3 Where the hard rules of brief s5 are enforced
| Rule | Enforcement point | Test |
|---|---|---|
| CERT-21, one entry point, every type | `ClaimRule.decide` in `domain/`; no other module computes it (catalog, ordering call `evaluateClaims`); literal check finds no type code in core | AC 1 to 3 |
| Fail-closed default; `NOT_APPLICABLE`; strictest row | Step 3 and 4 of 4.2; `CertificationType` invariant on `defaultBasis` | AC 4, AC 5 |
| Manufacturer basis conditions | Step 6 of 4.2 | AC 6 |
| One validity measure; no waiting for the job | `domain/validity.ts` (2.4), used by `ClaimRule`, badge data and the job | AC 7, AC 8 |
| Decision only in the request; nothing accepted from outside | No use-case input type has a decision, basis, certificate or status field; `inputs` echoed for `catalog`'s equality check | AC 24 |
| Approval bound to the reviewed submission | 3.2 row 3 guard in the same unit, under version | AC 14 |
| Negative decisions and revoke need a reason | Value objects of the commands | AC 13, AC 16 |
| Another person for manufacturer certificates | `ProductCertification.approve` invariant over the author and editor set of the revision | AC 20 |
| Issuer never deleted; active only with reference; registry choice only | `Issuer` invariants; no delete path; submission guard | AC 11, AC 19 |
| Ownership and Market from contexts | Seller-side repositories take the seller id from the actor as a required argument; PP 4 guard | AC 17, AC 18 |
| Files unusable until clean; locked once submitted | `UploadedDocument` state guard; storage port (9.2) | AC 21 |
| No personal data outside | `defineEvent` vocabulary; audit allow-lists (11); log fields ids and codes | AC 22 |
| Verified-with-issuer only by a reviewer | Only `record-issuer-confirmation` writes it | AC 23 |
| No model on deterministic paths | `platform/ai` allow-list excludes `domain/` and the decision use cases | AC 25 |

### 7.4 The access rule of `evaluateClaim`, badge data and the guard port (board 13 item 2)
Brief s5 and s8 item 22 noted that these are called under seller, admin, system and customer
actors with a seller id as input, which looked incompatible with "exactly one rule from the closed
set" (ADR-0018 decision 4). **Answer: no named exception and no ADR change is needed for the facade;
one named exception is needed for the port.**

| Surface | Rule | Why it is enough |
|---|---|---|
| `evaluateClaims` (badge data is inside its result), `matchClaimTerms`, `certificationTypes` | Two use cases behind one facade method: `anonymous` for request actors (admits anonymous and authenticated, never system; the gate passes the anonymous actor to `handle`) and `system` for handlers and jobs. Not exposed over HTTP | The approved pattern of `identity.sellerAccessOf` (ID 8.1) and `sellers.sellingEligibility` (SL 7.1). The answers are not personal (badge data is public by design, 4.5); ownership of the seller id is the caller's guarantee from its stored record (ADR-0028 d1), and the use case never reads the actor |
| `ClaimGuard` port | Not a use case: takes a `MarketContext` and texts, no actor; recorded in the checked-in list of non-permission declarations (PF 6.2 row 5) | The kind ADR-0019 decision 7 already admits for the AI switch reader (SL 7.6): under the user's `CallContext` a guard failure would silently drop AI output or, worse, depend on the user's keys. Confirmed by Ali 2026-10-07 (19.2 item 6) |
| `CatalogReferences` port (8.2) | Same named-exception kind, declared here, implemented by `catalog` | Product and category existence are not personal and needed under admin actors only |

Ruling (19.2 item 6): no ADR-0018 amendment. `ClaimGuard` and `CatalogReferences` go on the
checked-in exceptions list with Hassan's review, and a CI check enforces the list of their callers
(the composition root binding and the named consumers of 4.6 and 3.4, 3.7). A boundary check fails
the build if a use case of the anonymous and system pairs is reachable from a controller (L3,
slice 1).

### 7.5 Rate limits (set by Hassan at G2, 2026-10-07, as proposed)
| Item | Limit |
|---|---|
| Uploads | 30 files per seller per 24 h; 10 for a seller not yet approved (brief s9: unapproved sellers upload too) |
| Submissions (submit, resubmit, renew) | 5 per certificate per 24 h |
| Issuer requests | 3 per seller per 24 h |
| Draft saves | 60 per minute, 1,000 per 24 h per account (SL 6.5) |
| AIS-02 calls | Per `platform/ai` budget; additionally 10 per seller per 24 h |
| Facade batches | 100 queries or texts per call |
| Draft storage | 200 MiB of draft files per seller (5.1) |

Per-account counters fail closed (`access.unavailable`), as SL 6.5.

### 7.6 Read shape of a pending relaxation (types, policies, issuer reactivation; H1)
```ts
interface RelaxationProposalView {
  readonly id: Id;
  readonly subject: 'type-revision' | 'claim-policy-revision' | 'issuer-reactivation' | 'type-reactivation';
  readonly subjectId: Id;                     // type, policy or issuer id
  readonly basedOnRevisionId: Id | null;      // the published revision it was made from
  readonly proposedRevisionId: Id | null;     // null for a reactivation
  readonly proposer: { accountId: Id; displayName: string }; // display name via identity R-11
  readonly proposedAt: Temporal.Instant;
  readonly reason: { state: 'given'; text: string } | { state: 'erased' } | null; // the optional change reason (3.7), read from the revision or proposal, never from an audit row
  readonly diff: readonly {
    readonly path: string;                    // field key, `terms.<locale>`, or `row:<selector>`
    readonly before: string | boolean | null; // codes and values, never free text of a seller
    readonly after: string | boolean | null;
    readonly relaxes: boolean;                // why the second admin is needed
  }[];
  readonly state: 'pending' | 'approved' | 'rejected' | 'withdrawn' | 'superseded';
  readonly decidedBy: { accountId: Id; displayName: string } | null;
  readonly decidedAt: Temporal.Instant | null;
  readonly actions: { approve: Allowed; reject: Allowed; withdraw: Allowed }; // allowed + denial code (ID 8.6)
}
```
At most one pending proposal per subject; a new save while one is pending is refused
(`review.proposal-pending`) until it is approved, rejected or withdrawn. `superseded` marks a pending
proposal whose base was replaced by a tightening revision published meanwhile; it must be made again.
The approve denial for the proposer is `review.second-admin-required`. Where the proposer may approve
alone (3.6), `approve` is allowed and `selfApproval: { actionKey, subject }` names the two-step code to
ask for; it is null for everyone else and for every other subject.

## 8. Boundary

`certification` imports `sellers`' `index.ts` (facade) and, for the contact point and display
names of 12 and 7.2, `identity`'s `index.ts`. It imports neither `catalog` nor
`ordering`: they import `certification` (ADR-0028 d9). A cycle would fail the `no-circular` rule.
From `platform/` it needs: Market context, `Clock`, `IdGenerator`, UnitOfWork and outbox, inbox and
`runOnce`, scheduler, audit writer, `SubjectKeyService`, permission registry, `platform/mail/`,
Market configuration, the object storage port (9.2; the S3 client `@aws-sdk/client-s3` is imported only
in `platform/storage`, enforced by a boundary rule), and from `platform/ai` (slice 16) the model
entry point, switch evaluation, file pipeline and the `ClaimGuard` declaration.

### 8.1 Public facade (`contracts/certification.facade.ts`)
| Method | Returns | Access rule | Slice |
|---|---|---|---|
| `evaluateClaims(ctx, queries)` | `ClaimDecision[]` (4.1), badge data inside | `anonymous` and `system` pair | 1; badge 10; manufacturer 13 |
| `certificationTypes(ctx, { status? })` | Per type: code, status, published revision id, name and description keys per locale, icon key, mode, form settings | `anonymous` and `system` pair | 2 |
| `matchClaimTerms(ctx, texts: { locale, text }[])` | Per text: matched type codes and token spans | `anonymous` and `system` pair | 2 |
| `sellerCertificateOverview(ctx, sellerIds)` | Per seller: type codes with a valid certificate and with one awaiting review (for the sellers admin list column, brief s12; composed by the panel) | `permissions [seller-certificate.view]` | 7 |
| `productMaterialContentChanged(ctx, productId, productRevisionId)` | Suspends every approved manufacturer certificate covering the product (3.4) | `system` | 15 |
| `assertCategoriesRetirable(ctx, categoryIds)` | `ok`, or a refusal `category.referenced-by-policy` with the type codes whose `NOT_APPLICABLE` or `SELLER_REQUIRED` rows name the ids (3.7; B2). `catalog` calls it before a move, merge or archive and refuses its own use case on a refusal or an error | `anonymous` and `system` pair | 13 |
| `platformCategoriesRetired(ctx, categoryIds)` | Backstop after `catalog`'s commit: flags rows on those ids, alerts on a non-`SELLER_OR_MANUFACTURER` row (3.7) | `system` | 13 |

### 8.2 Ports
| Port | Declared in | Implemented by | Notes |
|---|---|---|---|
| `ClaimGuard` | `platform/ai` (part 1) | `certification/infrastructure` | 4.6, 7.4. Until part 1 exists, the matcher is reached only through `matchClaimTerms` |
| `CatalogReferences` | `certification/application/ports` (exported from `contracts/`) | `catalog/infrastructure`, bound in the composition root; unbound fails boot once slice 13 is merged | `publishedProductRevisions(market, ids)` (existence and the current published revision id, M3), `variantsOf(market, productId)`, `platformCategoriesExist(market, ids)`. Named exception (7.4). The answer to "event or port" (catalog brief s6; ADR-0028 d9) |
| `ObjectStore` | `platform/storage` (designed with slice 3; 9.2) | Platform adapter | First consumer |
| `MalwareScanner`, `DocumentInspector` | `certification/application/ports` | Infrastructure adapters (9.3) | Move to `platform/` when `catalog`'s photo pipeline needs them (catalog slice 12) |
| `AI switch reader` | `platform/ai` | `sellers` (SL 7.6) | Read by `platform/ai`, not by this module |

### 8.3 Events published
`certification.<subject>-<past participle>.v1`; payloads from the closed vocabulary (PP 5.3), ids
and enums only; no actor. Every event comes in the slice that changes the state (brief s11).

| Type | Payload | Consumers |
|---|---|---|
| `seller-certification-submitted.v1` | `sellerCertificationId`, `sellerId`, `submissionId`, `kind` | Own: auto-approval for self-declaration, AIA-01 (slice 17) |
| `seller-certification-withdrawn.v1` | ids, `cause` | — |
| `seller-certification-approved.v1` | ids, `typeId`, `kind` (`initial`, `resubmission`, `renewal`: the brief's "renewed") | `catalog` (tags come back: brief s4 c 5); own mail |
| `seller-certification-changes-requested.v1`, `-declined.v1` | ids | Own mail |
| `seller-certification-expired.v1`, `-revoked.v1` | ids, `typeId` | `catalog` (re-evaluate); own mail |
| `seller-certification-issuer-confirmed.v1` | ids | `catalog` (display copy) |
| `seller-certification-expiry-warning-due.v1` | ids, `thresholdDays` (enum of the configured values) | Own mail |
| `product-certification-approved.v1`, `-expired.v1`, `-revoked.v1`, `-suspended.v1` (ADR-0012 d6) | `productCertificationId`, `revisionId`, `typeId` | `catalog` |
| `product-certification-coverage-changed.v1` | `productCertificationId`, `revisionId`, `previousRevisionId` | `catalog` (ADR-0028 d6) |
| `product-certification-expiry-warning-due.v1` | ids, `thresholdDays` | `catalog` warns Offer owners (CERT-45; request C-6) |
| `claim-policy-changed.v1` | `policyId`, `revisionId`, `typeId` | `catalog` |
| `certification-type-revised.v1` | `typeId`, `revisionId`, `claimTermsChanged` | `catalog` (re-scan text, catalog Q6) |
| `certification-type-activated.v1`, `-deactivated.v1` | `typeId` | Storefront later (filters) |
| `issuer-deactivated.v1` | `issuerId`, `form` (`closed-to-new`, `derecognised`) | `catalog` (for `derecognised`: tags whose copy names this issuer, ADR-0028 d11); own mail |
| `issuer-request-answered.v1` | `issuerRequestId`, `sellerId`, `outcome` | Own mail |
| `relaxation-proposed.v1` | `proposalId`, `subject` | Own mail to the other admins (12) |
| `document-received.v1` | `documentId` | Own scan handler |

### 8.4 Events consumed (`presentation/subscribers/`, system actor, `runOnce`)
Only its own events: mail (12), the scan handler (3.8), self-declaration auto-approval (a rule-based
automation; no model, R2), and in slice 17 AIA-01 (13). No other module's event: `catalog` reaches
this module through facade calls from its own handlers (ADR-0028 d9).

### 8.5 Calls to `sellers`
| Call | Where | Notes |
|---|---|---|
| `sellers.approvedSellerZones` (request S-1; `sellers` domain design 7.1a) | `evaluateClaims` (T2, B1); the expiry job (8.6, `system` pair) | The chosen zone and the address zone of the approved revision only (non-provisional), `{ zone, addressZone }`, read through `approvedSellerZones`, the same answer for every caller; an unapproved seller has none, which is "no zone" and so "not allowed": correct, since such a seller cannot sell |
| `sellerSummaries(ctx, ids)` | Submit and approve guards | Zone, provisional allowed here (B1 ruling): these decide a review step, never the claim or the expiry status |
| `reviewerBusinessDetails(ctx, sellerId)` | Review page | Personal data; returned only to the reviewer, never logged, audited by `sellers` (SL 7.1) |
| `sellingEligibility` | Never | CERT-12: the claim and may-sell are separate questions; `catalog` asks both |

### 8.6 Jobs (`presentation/jobs/`, worker, per hosted Market)
| Job | Every | Work |
|---|---|---|
| `certification.expiry-and-warnings` | 15 minutes (set at G2; brief s7 "cadence and latency target") | Seller certificates whose boundary in the seller's current zone has passed: `approved` → `expired`, one event and one audit row each (AC 9). Warnings: threshold T is due from 00:00 local of the boundary's day minus T days, in the zone that gave the boundary (the 1-day warning starts on the expiry date). One stored marker per (submission, threshold), so a re-run creates nothing (AC 9). When several thresholds are due at once (approval close to expiry, or the job was down), only the smallest due threshold is sent and the larger ones are never sent for that submission; a renewal is a new submission and starts afresh. Manufacturer certificates in the Market zone, same. Bounded batches of 100. Target: status and event within 30 minutes of the boundary (evaluation is already "no" at the boundary). Alert when a run fails twice in a row (brief s9) |
| `certification.purge-drafts` | Daily | Drafts never submitted and refused files older than the retention value (5.1); waits for counsel; deletes draft objects |

The job reads the sellers' zones only through `approvedSellerZones` (the `system` pair), per batch of 100, outside any unit; it does not read `sellerSummaries`. Its boundary is exactly the claim's (2.4 rule 2): the earliest of the stored boundary and the boundary in each current approved zone (`zone`, `addressZone`) that is usable. So the `expired` status neither lags the claim nor runs ahead of it: a provisional zone could end the record before the claim does, and `expired` is undone only by a renewal. A seller with no usable approved zone, and every seller of a page whose zone read failed, is expired at the stored boundary; the claim already answers "no" for such a seller (`seller-zone-missing`), and the status never grants or denies (2.4 rule 4). A failed zone read marks the Market's run as failed (alert rule above); until it succeeds the status may lag the claim by up to the 26 h selection margin. Concurrency per PP 7: safe to run twice.

## 9. Documents and storage

### 9.1 What is stored where (ADR-0009 decision 5, VER-07, brief s5)
| Object | Area | Key | Lock |
|---|---|---|---|
| Uploaded file before submission | Draft bucket: no versioning, or a lifecycle rule that expires non-current versions (M7; period with Kazem and Hassan in ADR-0029); bytes encrypted under the seller's subject key like evidence (M7) | Random id | None; deleted on submit, removal or purge |
| Document of a submission or manufacturer revision | Evidence bucket with Object Lock, retention mode; the period is set per object at promotion from the Market's retention configuration; no bucket default before counsel answers (T6 ruling) | Content address: SHA-256 of the stored bytes (ciphertext, 9.4) | Never overwritten; a replacement is a new object |
| Preview renditions (server-made PNG pages, metadata stripped) | Evidence bucket beside the document | Derived from the document key | Same lock |

### 9.2 `ObjectStore` port (platform; first consumer; ADR-0015 trigger "object-storage client")
Contract only; Hossein and Ali design the adapter with the ADR-0016 review (slice 3): `putDraft`,
`deleteDraft`, `promote(draftKey, expectedHash, retainUntil) → evidenceKey` (copy, verify that the
hash equals the one recorded when the document became `clean`, M7; set the lock period; delete the
draft), `get(key)` as a
stream, `head(key)`; every call takes the `MarketContext` and the bucket names come from the Region
Stack configuration. No public URL and no presigned URL in Phase 3: bytes reach a browser only
through the API (9.4). The local server must support versioning and Object Lock in retention mode
(the criterion board 13 item 6 adds to ADR-0016's table). Fallback if no maintained candidate does
(Ali S5): the lock exists in production only, proven by a staging smoke test before the first
production upload, and the gap is recorded in ADR-0029; the adapter never fakes a lock. The S3 client
is `@aws-sdk/client-s3`, imported only in `platform/storage` (boundary rule; 15).

### 9.3 Intake checks (brief s5, s9; AC 21)
1. Size and count limits (5.1) checked while streaming; over the limit stops reading.
2. Type by content inspection only; allowed: JPEG, PNG, PDF, and HEIC/HEIF (phone cameras) only if
   spike 2 shows a decoder that meets 15; otherwise HEIC is refused with a "convert to JPEG" message
   (copy by Hadi). Refused always: SVG, HTML, Office formats, archives, encrypted PDF, PDF with
   JavaScript, actions, embedded files, forms or XFA (brief s5), and polyglots (a file that also
   parses as another type; L5).
3. Malware scan through `MalwareScanner`; a timeout or error is `refused` (`file.scan-failed`).
4. Parsing and rasterising run in a separate sandboxed process with CPU, memory and time limits
   and no network (`DocumentInspector`; brief s7 "parser sandbox"): rasterising at most 150 DPI,
   at most 512 MiB decompressed size and process memory (L5). Images are decoded and
   re-encoded; EXIF and other metadata (location) never reach a preview, a customer or a model
   (brief s9).
5. These checks are this module's (and later a shared platform intake), **separate from**
   `platform/ai`'s file pipeline (brief s7): the AI pipeline only ever receives `clean` documents
   (ADR-0019 decision 9).
6. A file refused as malware (`file.malware`) is never served, previewed or sent to a model; its
   retention is part of owner question 2 and waits for counsel (19.1).
7. When a document becomes `clean`, the hash of its stored bytes is recorded; promotion checks it
   (M7, 9.2).

### 9.4 Serving and encryption
| Topic | Design |
|---|---|
| Preview | Streamed by the API through `own-document.preview` or `seller-certificate.review-read`, PNG only, `Content-Type` fixed, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: sandbox`, `Cache-Control: no-store`, `Content-Disposition: inline` |
| Original | `document.download` only: `Content-Disposition: attachment` with a server-made file name, `application/octet-stream`, audited per read (AC 21) |
| Separate origin (brief s8 risk, board 13 item 6) | **Toss-up T5. A (recommended for Phase 3):** no separate origin; only re-encoded PNG previews are ever shown inline, originals are attachments. **B:** a cookieless origin with short-lived signed URLs, the infrastructure `catalog` needs for public photos (board 15 item 6). **Ruling (2026-10-07):** A for `certification` only, on conditions: inline content is only server-made PNG; every download sends `nosniff` and `Content-Security-Policy: sandbox`; no presigned URLs. The cookieless origin B is required before `catalog`'s public photos and is decided in ADR-0029 |
| Encryption of the bytes | **Toss-up T6. A (recommended):** each document is encrypted under the seller's subject key before it is stored (envelope: a random data key per file, wrapped with the subject key), so erasure is key destruction even under Object Lock (ADR-0009 decision 6) and the content address is over ciphertext (no plain hash of personal data). Needs a byte-oriented operation on `SubjectKeyService` (request P-1). Manufacturer documents (no seller) use a platform key. **B:** governance-mode lock, erased by a privileged delete; weaker evidence guarantee and a privileged role to protect. **Ruling (2026-10-07):** A, with the lock period set at promotion from Market configuration and no bucket default before counsel. Draft bytes are encrypted the same way (M7) |

### 9.5 Retention
Submitted documents follow the Market's legal retention first (ADR-0009 decisions 6 and 7);
never-submitted drafts and refused files are purged (8.6). All periods wait for counsel (brief s11).

## 10. Personal data

### 10.1 Fields and keys
All seller certificate data is personal (brief s5). Subject: the seller id (key created by
`identity` with the `SellerAccess`, as in SL 8.1). Labels `certification.<record>.<field>`.

| Field | Live | In submissions and history |
|---|---|---|
| Certificate number, location and scope as read, reason and note texts, issuer-confirmation reference, self-declaration note, AI suggestions (13) | Encrypted | Encrypted |
| Documents and previews, draft files included | Encrypted bytes (T6, M7) | Same |
| Type, issuer id, dates, status codes, check codes, flags | Clear | Clear |
| Manufacturer certificate fields | Clear except the number and documents, confidential under a platform key (ruling 19.2 item 9) | Same |
| Issuer request typed name | Encrypted (a seller's text) | — |

### 10.2 Keyed indexes and hashes
`CertificateNumberIndex` and `DocumentIndex`: HMAC-SHA-256 under a stack secret, with the Market and
type in the input, over the normalised number and over the plaintext bytes; used only for the
reviewer's duplicate hint (3.2 rule 6). The secret differs from `sellers`' `IdentifierIndex` secret
(boot check), is never logged, is backed up like the KEK (SL 7.6). Submission `contentHash` uses
`SubjectKeyService.hmac` (SL 2.4 rule 2). On the seller's erasure (key destruction, ADR-0009
decision 6) the seller's rows of both indexes are deleted, because a stack-secret HMAC survives the
subject key (L4; slice 7, with the erasure handler; the only `DELETE` grant on these tables).

### 10.3 Never outside the module
No personal field in an event, the outbox, an audit `before` or `after`, a log line, an error or a
URL (AC 22; VER-13). Searches are POST bodies; request bodies are not logged; responses with
decrypted data carry `Cache-Control: no-store`; panels keep unsaved drafts in memory only (SL 8.3).

## 11. Audit and history

**Audit** (`platform.audit_log`, in the transaction of the change; `before` and `after` hold ids,
codes and booleans only; each decision row carries the submission or revision id, a keyed hash and
the type revision id, AC 22): `certification.seller-certification.approved`, `.changes-requested`,
`.declined`, `.revoked`, `.expired` (system actor), `.renewal-approved`;
`certification.type.relaxation-requested`, `.relaxation-approved`, `.reactivation-approved`;
`certification.claim-policy.relaxation-requested`, `.relaxation-approved`;
`certification.issuer.reactivation-requested`, `.reactivation-approved` (H1: each its own row);
`certification.review-check.recorded` (one per new row, M6), `certification.issuer-confirmation.recorded`;
`certification.document.downloaded`, `certification.history.viewed`,
`certification.review-page.viewed`; `certification.type.revised`, `.activated`, `.deactivated`;
`certification.issuer.created`, `.seeded` (system actor), `.activated`, `.closed-to-new`, `.derecognised`;
`certification.issuer-request.answered`; `certification.product-certification.recorded`, `.edited`,
`.approved`, `.rejected`, `.suspended`, `.reinstated`, `.revoked`, `.expired`;
`certification.claim-policy.revised`. No row holds the change reason: the type and policy revision
rows and the reactivation rows (all four reason sites of Q-C9) carry the revision or proposal id and
`reasonGiven` (boolean); the text stays on the revision or proposal (3.7; Ali, 2026-10-08). A seller's own submit or withdraw is not an audit row (it is
history), as SL 9.

**Status history** (CERT-17, V4, append-only and never updated (M6, 3.2 rule 8), owned here; brief s8 item 7): one row per transition of
3.1 and 3.4: from, to, instant, actor kind and account id, reason code, the encrypted note. The
first row is written at the first submission: creating or editing a draft writes none, so a
never-submitted record holds no history and can be deleted (3.1; Q-C1). The table comes with slice 5
(first submission); the minimal read (current status, reason, who and when) with slice 7; the full read with slice 11
under `document.view`.

## 12. Mail

Sent through `platform/mail/` from handlers of own events, in the worker, system actor; read,
render and send outside any unit, then `runOnce` (ID 9). Templates
`certification.mail.<template>`; locale the Market's default; values escaped. Recipient: the Seller
Owner's sign-in address and locale through `identity`'s contact point (SL request R-4, accepted).
Until `notifications` (Phase 6) mail is the only channel (brief s8 item 11).

| Template | Trigger |
|---|---|
| Approved; changes needed (reason, next step); declined (reason) | 8.3 events |
| Expiry warning 30, 14, 1 days: consequence and "submit by" date (brief s4 c 2) | `-expiry-warning-due` |
| Expired; revoked (reason) | 8.3 events |
| Issuer no longer recognised: why and what to do (Q6) | `issuer-deactivated` with `derecognised`, one per affected seller |
| Issuer request answered | `issuer-request-answered` |
| To admins: a relaxation proposal is waiting (7.6) | Proposal raised (own event `relaxation-proposed.v1`, internal: ids only). Sent to every other admin of that Market holding the approving key (`type.edit`, `claim-policy.edit` or `issuer.edit`), never the proposer; no values in the mail, only the subject kind and a link to the proposal. If no such admin exists, nobody is mailed and the proposal stays `pending`: the proposer can never approve it (H1) |
| To reviewers: new submission in the queue | `-submitted`, coalesced to at most one per Market per hour (proposal) |

## 13. AI uses (ADR-0019; slices 16 and 17, optional for launch)

Designed only as far as this module's side; the rest waits for `platform/ai` part 1, which declares
the switch evaluation, budget, file pipeline and `ClaimGuard` (brief s3; ADR-0019 decision 6).

| Topic | AIS-02 (fill from document) | AIA-01 (read for the reviewer) |
|---|---|---|
| Capability scope | Seller-scoped; off unless the Market and the per-seller switch are on (Q4: off for a new seller until an admin switches it on) | Seller-scoped; the same switch stops it for that seller's files (ADR-0019 decision 7) |
| Trigger | The seller presses "fill from document" (`own-certificate.fill-from-document`), synchronous, outside any unit; refused in acting-as (R3) | Asynchronous: own handler of `-submitted` (system actor, no tools); Market from the envelope, seller from the record, switch evaluated again (R3) |
| Input allow-list (R5) | One `clean` document's pages through the file pipeline; the Market's issuer names of the selected type; the type's field list. Never another seller's data, the business details, the number index | The same document's flattened rendition the reviewer sees; the submitted form values; the issuer's registry name and state |
| Output (closed schema, R9) | Per field: suggested value or `not-found`; issuer only as an id from the registry or `no-listed-issuer-found` (never a nearest guess); dates as dates; uncertainty as a word from a fixed list. Type, ticks and attestations are never suggested (R14) | Per field: one state from a fixed list (`read-same`, `read-different`, `not-found`, `unreadable`) plus the read value as a quotation; no sentence, no score, no "all clear" (R6); a fixed list of what was not checked (authenticity, seal, issuer enquiry). For a field AI filled and the seller accepted unchanged, `read-same` is not shown |
| Effect | A draft: each field accepted, edited or rejected by the seller; no "accept all"; the record changes only through `save-draft` and `submit` (R4). Per field provenance `manual`, `ai-accepted`, `ai-edited` stored in the submission and shown to the reviewer | Shown on the review page only; never orders the queue, ticks a check, makes a notification, or counts as a second person (R2) |
| Storage (R12) | Suggestion records bound to the document's content address, encrypted under the seller's key; discarded when the document changes; retention with the draft | Result bound to the document address; a new document drops it |
| No-AI path | Upload and manual form never wait; states "reading", "could not read", "partly read", "limit reached", "AI is off" never block (brief s4 a 5) | The same page without the section, with a plain reason (brief s4 b 4) |
| Done (ADR-0019 decision 9) | Synthetic versioned evaluation set, claim leakage 0, allow-list respected, canaries across sellers and Markets, injection samples one in a file, inert rendering, non-AI path walked, both Markets, `pnpm verify` offline | Same |

## 14. Slices

### 14.1 Order, size and security gates
Every slice is one branch and one PR (rule 13), tested on AU and ZZ and the four zone fixtures,
with Hassan's review (tier A; every slice touches the CERT enforcement path, a file surface or an
AI surface). Sizes as ID 12.1.

| # | Slice | Size | Needs first | Hassan checks |
|---|---|---|---|---|
| 0 | ADR-0028 accepted (7.4 confirmed by Ali 2026-10-07) | — | This G2 | — |
| 1 | `CertificationType` (minimal), `SellerCertification` with a test-only path to an approved submission, `validity.ts`, `ClaimRule`, `evaluateClaims` (seller basis, default, `NOT_APPLICABLE`), outbox and inbox | M | `sellers` slices 1 and 2; the fixed zone read of S-1 (its `sellers` mini-review); identity 8a (registry); ADR-0030 accepted (raw read helper, data design 7.2) | Fail-closed matrix; AC 1 to 4, 8; the earliest-of-three boundary (a Sydney-address seller choosing `Australia/Broken_Hill` never gains 30 minutes; AU and ZZ); a missing or unresolvable `zone` or `addressZone` is `seller-zone-missing`; no actor read; same answer under every caller (B1); CI check that the anonymous and system pairs are not reachable over HTTP (L3) |
| 2 | Type revisions with form settings, default basis, claim terms; seeds (AU, ZZ); `Issuer` with expert reference; `certificationTypes`; `matchClaimTerms` | M | 1 | Matcher normalisation and corpus, incl. separator-removed, digit-to-letter and cross-locale cases (M8); seed path exemption; type relaxation pending a second admin, `verificationMode` immutable (H1) |
| 3 | `ObjectStore` port and adapter; local server in compose; draft and evidence buckets | M | ADR-0029 accepted (storage parts); spike 1; the dependency approvals of 15 | Bucket policy; no public access; draft bucket lifecycle (M7); promote checks the clean hash (M7); no fake lock (S5) |
| 4 | Intake: inspection, scanner, sandbox, previews, preview and download use cases, `document.view` | L | 3; ADR-0029 intake parts; spike 2; P-1 | The whole of 9.3 and 9.4 incl. the sandbox caps and polyglot refusal (L5) and draft encryption (M7); joins the penetration-test scope (ADR-0018 decision 7) |
| 5 | Add a certificate: draft, upload, review step, submit, withdraw by edit; limited sign-in entries | L | 4; I-1 | Status history table (first row at submission, 11); AC 10, 11, 17, 21; acting-as refused, and refused when unsure (M5); document owner, purpose and state at save-draft and submit (L2) |
| 6 | Issuer request and queue | S | 5 | Typed name never reaches an issuer |
| 7 | Queue and review page, checks, scope, issuer confirmation, approve, changes needed, decline, minimal history, mail, `sellerCertificateOverview` | L | 5; `sellers` slice 9 (`reviewerBusinessDetails`); R-4 and R-11 of `identity` | AC 13, 14, 22, 23; append-only grants and trigger (M6); index rows deleted on erasure (L4) |
| 8 | Resubmission and renewal | M | 7 | AC 15 |
| 9 | Expiry and warnings job, events, mail | M | 7 | AC 8, 9; idempotence |
| 10 | Badge data in `ClaimDecision` | S | 7 | AC 23; nothing personal |
| 11 | Revoke; full history read | S | 7 | AC 16, 22 |
| 12 | Type and registry admin pages' use cases; the two deactivation forms; derecognition mail; issuer and type reactivation by a second admin | M | 9 | AC 19; H1 |
| 13 | `ClaimBasisPolicy` with relaxation by a second admin; manufacturer basis in `ClaimRule`; `CatalogReferences`; `assertCategoriesRetirable` and the `platformCategoriesRetired` backstop | M | 12; `catalog` implements the port (C-3) and calls the check (C-4) | AC 4 to 6; policy change audit; strictest of all matching rows, `SELLER_OR_MANUFACTURER` never on handling (M1); category retirement refused (B2); H1 |
| 14 | `ProductCertification` and coverage with product revision ids; another person | L | 13 | AC 20; coverage revision; product revision mismatch is `not-covered` (M3); a variant-narrowed entry never matches `variantId = null` (L1) |
| 15 | Manufacturer expiry, suspend, revoke, material change, warnings event | M | 14; `catalog` C-2 | AC 7 |
| 16 | AIS-02 with `platform/ai` part 1, `ClaimGuard` adapter | L | `platform/ai` part 1; ADR 3 (provider); `sellers` slice 16 | R15 review; AC 26 to 28, 30, 31 |
| 17 | AIA-01 | M | 16 | AC 29, 30 |
| 18 | Panel screens (frontend; one PR per row of `ux.md`) | XL in all | Figma and F0 (ADR-0017); each after its backend slice | Frontend track |

On the path to the first sale: 0 to 11, and `catalog`'s tag slices after 1, 2 and 10 (catalog
brief s11). Launch-required, not first sale: 12 (derecognition is the safety valve of Q6). Built in
Phase 3 and off in AU until the two preconditions: 13 to 15 (Q2). Optional: 16, 17. Slices with a
migration: 1, 2, 4, 5, 6, 7, 9, 13, 14 (Mojtaba places them). About 17 backend PRs; no date until
Javad has the pace of `identity` and `sellers`.

### 14.2 Platform triggers (ADR-0015 decision 3) pulled by `certification`
| Trigger | Slice |
|---|---|
| Object-storage client and the local server (ADR-0016 decision 3) | 3 |
| First file intake (scanner, sandbox, preview) | 4 |
| First zone-aware job per party ("daily at the seller's local midnight", ADR-0005 decision 6) | 9 |
| `platform/ai` and the CI rules of R2 and R7 | 16 |
| Byte encryption on `SubjectKeyService` (T6 A accepted) | 4 |
| Not pulled: the extension-point registry and `AttributeSchema` (fixed form; brief s11), Redis, Market configuration in the database | — |

### 14.4 Slice 7 as built (admin review; 2026-10-17)
- **Keys.** `certification.seller-certificate.view` (queue, `sellerCertificateOverview`), `.review` (page, checks, scope, issuer confirmation, files) and the protected `.approve`, which all three decisions need (approve, request changes, decline). A default role never lists a protected key, so the new default role `certification-reviewer` and `onboarding-compliance` v5 hold view and review; the Platform Administrator grants `.approve` in a custom role (the pricing H4 precedent). `viewer` v10 gains view.
- **Checks and reasons** are checked-in Market files, `config/certification-review/<MARKET>.json` (ZZ in code for tests), loaded by `CheckedInReviewPolicy`; a Market without a file cannot be reviewed (fail closed). The words are working texts until Reza's ux-copy.
- **Duplicate hint.** HMAC-SHA-256 rows (`certificate_number_index`, `document_index`) are written at submit and upload under the module's stack secret, so the hint needs no decryption and no key at review time. They exist only for files and submissions made after this migration. The erasure handler that calls `eraseIndexRows` (L4) is not wired yet.
- **Late confirmation** is allowed on the approved submission; it moves the record version (the next decision names the new one) and publishes `seller-certification-issuer-confirmed.v1`.
- **Reviewer file download** is `GET .../documents/{id}`, off unless `CERTIFICATION_REVIEWER_DOCUMENTS_ENABLED=true` (the PDF scan hardening of PR 382 follow-up has to merge first). The review page lists the files either way.
- **Mail.** Approved, changes requested and declined mails go to the seller Owner through the module's own events (`certification.*-mail` subscriptions); the Market's plain reason label is in the text, the reviewer's free text and the number never are.

### 14.5 Slice 6 as built (issuer request and queue; 2026-10-17)
- **Routes.** Seller: `POST /certification/seller/issuer-requests` (type code, typed name, one file as base64 on the larger-body route; refused for a type without an issuer registry, `type.no-issuer-registry` 409). Admin: `GET /certification/admin/issuer-requests` (open requests, oldest first, no typed name), `GET .../{id}` (typed name decrypted, active issuers of the type, the Market's reasons), `GET .../{id}/documents/{documentId}` (behind `CERTIFICATION_REVIEWER_DOCUMENTS_ENABLED`) and `POST .../{id}/answer` (once, under the version).
- **Keys.** `certification.issuer.view` (queue, read, file; held by `onboarding-compliance` v6 and `certification-reviewer` v2, not by `viewer`, because the read decrypts seller text) and the protected `certification.issuer.edit` (the answer; granted by the Platform Administrator in a custom role).
- **Answer.** `issuer-added` names an active issuer of the request's own type and Market (the admin creates it in the registry first, slice 12; another type is `issuer.not-found`); `not-accepted` gives a reason code of the Market's `issuerRequestReasons` in `config/certification-review/<MARKET>.json` (a Market without the list cannot answer, fail closed). It publishes `certification.issuer-request-answered.v1` (ids and outcome only) and writes `certification.issuer-request.answered`; the read and the file read are audited too (`.viewed`, `.document-downloaded`), beyond 11's list, as VER-14 does for certificates.
- **Typed name.** Encrypted under the seller's key (`certification.issuer-request.typed-name`) and shown only to the admin read. No event, audit row, log line or mail carries it, and it never reaches an issuer; the answer mail to the seller Owner names the type and, for `not-accepted`, the Market's reason label only.
- **One open request per seller and type.** A second is refused with `issuer-request.already-open` (409) before the file work, and by a unique partial index under a race; it still counts against the 3 a day. Once answered, the seller may ask again.
- **Seller status.** A draft of a type with an open request of the same seller shows `draft-issuer-not-listed`.

### 14.6 Slice 8 as built (withdraw by edit, resubmission, renewal; 2026-10-17)
- **Withdraw by edit (3.2 row 2, AC 14).** While a submission is pending, `PUT .../certificates/{id}`, `POST .../documents` and `DELETE .../documents/{documentId}` that change something answer `certificate.edit-withdraws-submission` (409) and write nothing; the same request with the query `withdrawPending=true` (the panel's DG2) withdraws the submission (decision `withdrawn`, cause `edited`, history row, `seller-certification-withdrawn.v1`) in the unit that writes the edit, under the root's version guard, so a reviewer's decision in between makes it `conflict.stale`. A draft save is one version step (the draft goes into the withdrawal's root update); a file change is two (withdrawal, then the file), in one unit. A save that changes no value while pending writes nothing. The answer names `withdrawnSubmissionId`. A never-approved record goes back to `draft`; an approved or expired one keeps its status and approved submission (`statusAfterWithdraw`).
- **Resubmission and renewal** use the existing submit (kinds of 3.2 row 1); the draft keeps the last submitted values, so the correction and renewal forms come prefilled. A renewal starts without the issuer confirmation: `evaluateClaims` reads the approved submission only, so a pending, sent-back or withdrawn renewal never changes validity before its approval, and past its own boundary the old one is invalid (AC 15; covered over the real tables in `test/db/certification-review.db-spec.ts`).
- **`approved-renewal-changes-needed`** (open item of slice 7): shown when the record has an approval, nothing is pending, the newest submission was sent back and the approved one is still valid; `submitBy` carries the instant the approved one stops counting. The seller's records carry `latestOutcome` (the decision of the newest submission), read in one bounded statement on the `(market_id, seller_certification_id, submission_no)` key (Mojtaba N1). A declined renewal shows plain `approved` (3.1 and 3.2 row 5 as reworded by the PR #391 mini-review).
- **Review fixes (PR #391).** The review page lists only submissions up to the number the root read saw, and an undecided entry is shown `pending`, never an error (L1); its audit row names `otherSubmissionIds` (I1). The withdraw-by-edit log line is written after the unit commits (L2). An upload refused for want of confirmation (or any other `#room` refusal) spends no upload attempt (L3). A record with an approval is never left `in-review` by a withdrawal (I2).
- **Review page.** `otherSubmissions`: the record's other submissions, newest first (at most 10, plus the approved one when older), each with its derived status (`approved`, `superseded`, `changes-requested`, `declined`, `withdrawn`, `pending`), decrypted number and reason text, withdrawal cause and, for an approval, `validUntil`: the earlier submission and its reason for a correction, the certificate in force beside a renewal (AC 15). The decision unit does not read the list. No migration: the newest-submission read uses the `(market_id, seller_certification_id, submission_no)` unique index.

### 14.7 Slice 9 as built (expiry and warnings job; 2026-10-17)
- **Job.** `certification.expiry-and-warnings` (worker, every 15 minutes, lock key `3131801444743177164`) calls `ExpireSellerCertificates` (rule `system`) per hosted Market. Pages of 100 on A9 (`approved`, stored boundary before now + 26 h + the largest threshold), keyset on (boundary, id), at most 50 pages a run. The sellers' approved zones are read per page outside any unit (`approvedSellerZones`, system pair). Each record that acts gets its own unit: lock first (the version guard moves the root's version), read again, decide again with the run's instant, write. A lost race (`conflict.stale`, lock wait) writes nothing and the next run retries.
- **Expiry.** `approved` → `expired` with one history row (system actor), one audit row `certification.seller-certification.expired` (system actor) and `seller-certification-expired.v1` (ids, `typeId`). A pending renewal stays pending. The claim never waits for this (2.4 rule 4).
- **Boundary (as amended in 8.5, 8.6 and 5.1 on 2026-10-17, PR #394 review).** The job acts on exactly the claim's boundary: the earliest of the boundary at approval and the boundary in each current approved zone that is usable. The approval boundary is recomputed from the expiry date in the approval zone, as `validity.ts` does, so the job and the claim agree under a tzdata change (Hassan I1); the stored instant is used only without a usable approval zone.
- **Warnings.** One marker per (approved submission, threshold) in `certification.expiry_warnings` (migration `20261017160000_certification_expiry_warnings`; insert-only; threshold CHECK 1 to 366), with `seller-certification-expiry-warning-due.v1` (ids, `thresholdDays`) and a version step, no audit row (11). Threshold T is due from 00:00 local of the boundary's day minus T days in the zone that gave the boundary (the 1-day warning starts on the expiry date). When several thresholds fall due together (approved close to expiry) only the most urgent is sent and the others never are. No warning for a type without expiry.
- **Settings.** In the `certification` section of `config/markets/<code>.json` (5.1; AU 30, 14, 1 and 7; ZZ from the test fixture, 2). A hosted Market without it stops the start-up. Slice 7's review-policy loader now stops the start-up too when `config/certification-review/` is missing or a hosted Market has no file.
- **Paging and faults.** The cursor and the stop condition come from the raw rows of each page (Mojtaba C1, Hassan L1): a selected row that cannot be a candidate (approved without an approved decision) is counted as `inconsistent` and logged, and paging still moves past it. With a cursor the selection also carries the lower bound `approved_boundary_at >= cursor` so the cursor is in the index condition (Mojtaba R1). A record whose write fails for any reason but a lost race is rolled back, logged and counted as `failed`; the run goes on and the Market's run is marked failed.
- **Scale (Hassan L3).** A run reads at most 50 pages (5,000 candidates) and reports `capped`; the next run, 15 minutes later, continues from the start of the window. Past about 5,000 approved certificates inside the window per Market, the page cap or the cadence needs a revisit.
- **Mail.** `certification.expiry-warning-mail` and `certification.expired-mail` (own events, `runOnce`): the expiry date as a local date ("expires on {date}", never a count of days), the consequence and, while it is still ahead, the submit-by date (expiry date minus `renewalSubmitByDays`), else "submit now". No mail once the record moved on (renewal approved, revoked), and no warning delivered after its certificate's boundary (Hassan I2). English working texts; Persian later.

### 14.8 Slice 11 as built (revoke; full history read; 2026-10-17)
- **Routes.** `POST /certification/admin/seller-certificates/{id}/revoke` (body `version`, `reasonCode`, optional `reasonText`; closed body, CSRF) and `GET .../{id}/history` (`beforeId`, `limit` 1 to 100, default 50; newest first; `Cache-Control: no-store`).
- **Keys.** The protected `certification.seller-certificate.revoke` and `certification.document.view` (no default role lists either; the Platform Administrator holds them and grants them in a custom role). 7.1 is amended accordingly: the Certification Reviewer is not a default holder of `document.view`; a default role never lists a protected key (R11), so it gets it only through a custom role, as with `.approve`. No role seed changed.
- **Revoke (3.1 last row).** From `approved` or `expired` with an approved submission only; `revoked` again is `certificate.revoked` (409), anything else `certificate.not-revocable` (409). The reason is a code of the Market's `reasons` listed under the new outcome `revoked` (`config/certification-review/<MARKET>.json`; working texts); the optional note is sealed under the seller's key (label `certification.history.note`) on the history row. One lock-first unit (`lockForDecision`, then re-read and re-check): a pending renewal or correction gets the decision `withdrawn` (cause `revoked`, actor admin), one history row (`approved` or `expired` → `revoked`, naming the approved submission), the root `revoked` with the approved pointer kept, the audit row `certification.seller-certification.revoked` (approved submission, its type revision, the withdrawn submission, `noteGiven`) and `seller-certification-revoked.v1` (ids, `typeId`). One event per transition: the withdrawal is not published separately as `-withdrawn.v1` (3.2 row 2 amended: a future consumer of `-withdrawn.v1` must also handle `-revoked.v1`). A note that cannot be sealed (the seller's key erased) is refused as `validation.failed` on `reasonText` with `key-unavailable`, not `access.denied`; the revoke without a note still works. A renewal decision, a seller's edit, submit or withdrawal and the expiry job move the same version, so the second to commit gets `conflict.stale` (the job counts it `contended`); covered in `test/db/certification-revoke.db-spec.ts` for the renewal decision, the seller's withdrawal and the job, each in both orders.
- **Effect.** `evaluateClaims` grants only `approved` (2.4 rule 1) and statement S1 skips `revoked`, so the claim is "no" from the commit. The (seller, type) place of T1 is free again. The seller sees `revoked` (3.3) and gets the revoke mail (Market reason label; never the note) through the existing decision-mail use case (`certification.revoked-mail`).
- **History read.** Every row with statuses, submission, actor kind and account, reason code and Market label, and the note decrypted outside any unit (an erased key shows none); one `certification.history.viewed` audit row per read naming the returned row ids. No migration: the A13 index serves it.
- **Not built here.** The seller panel's own read still shows no reason text or label for any decision (3.3 code only; built in 14.15); the reviewer document download still uses `.review` behind its switch (14.4), not `document.view`.
- **Open (tracked elsewhere).** Hassan L1: the admin reads that decrypt (review page, history) do not yet refuse an acting-as session; to be settled with identity's acting-as (SEL-08). Hassan M1: `catalog` does not yet consume `seller-certification-revoked.v1` or `-expired.v1` to re-evaluate tags; until it does, tags stay listed but `evaluateClaims` already answers "no" at every check.

### 14.9 Slice 12 as built (type and issuer registry; deactivation forms; reactivation by a second admin; 2026-10-17)
- **Routes.** `certification/admin/types`: `GET` list, `GET {typeId}`, `POST {typeId}/revisions`, `/deactivate`, `/reactivation`, `/relaxations/{proposalId}/approve`, `/reactivations/{proposalId}/approve`, `/proposals/{proposalId}/reject` and `/withdraw`. `certification/admin/issuers`: `GET` list (`typeId`, `state`, `afterId`, `limit`), `GET {issuerId}` (with the approved-certificate count the derecognition form confirms), `GET {issuerId}/expert-reference` (`private, no-store`; audited; refused in a Login as Seller session), `POST` create, `/activate`, `/close-to-new` (form 1), `/derecognise` (form 2, body `affectedCertificates`), `/reactivation`, `/reactivations/{proposalId}/approve`, `/proposals/{proposalId}/reject` and `/withdraw`. Closed JSON bodies, CSRF, writes under the version read. A proposer approving or rejecting, or another admin withdrawing, is 403 (`review.second-admin-required`, `review.proposer-cannot-reject`, `review.not-proposer`).
- **Keys.** New `certification.type.view` (every default admin role; seeds raised: onboarding-compliance 7, catalogue-moderator 6, operations-support 3, finance 3, viewer 11, certification-reviewer 3) and the protected `certification.type.edit` (no default role, as `issuer.edit`).
- **Second admin (H1).** Type relaxation, type reactivation and issuer reactivation are rows of `relaxation_proposals`; the use case refuses the requester and the table's CHECK refuses a decider equal to the proposer. Any type save is refused (`review.proposal-pending`) while a type-revision proposal waits, so `superseded` is used only when form 2 clears a pending issuer reactivation.
- **Forms.** Form 1 (`closed-to-new`) and form 2 (`derecognised`, terminal) publish `issuer-deactivated.v1` (`issuerId`, `form`); form 2 counts the approved certificates before and after taking the row (version guard) and refuses a changed count (`issuer.confirmation-count-mismatch`, 409). Type deactivation publishes `certification-type-deactivated.v1`, approval of a reactivation `certification-type-activated.v1`, a published revision `certification-type-revised.v1`, a new proposal `relaxation-proposed.v1` (no consumer yet).
- **Inactive type, inactive issuer and the approval.** The approval share-locks the type and issuer rows (named statements `certification.share-type`, `certification.share-issuer`) and refuses a first approval on an inactive type (`type.inactive`); a seller's first submit of an inactive type is refused too. Renewals of an approved certificate continue.
- **Mail.** `certification.derecognition-mail` (rule `system`) mails each affected seller Owner once per delivery (English text; Persian open), pages of 100; at least once, so a retried delivery can repeat a mail.
- **Encryption.** Expert references sealed under the Market's platform subject (labels `certification.issuer.expert-reference`, `certification.relaxation-proposal.expert-reference`); the subject row and key are created on first use, not by the seed (data design 3.22 amended). Change reasons under a key per revision or proposal (`certification.registry-change.reason`).
- **Audit actions added beyond section 11.** `type.reactivation-requested`, `issuer.expert-reference-viewed`, `relaxation-proposal.rejected`, `relaxation-proposal.withdrawn`.
- **Built after slice 12 (request X-1).** Facade method `matchCandidateClaimTerms(context, {typeCode?, termsByLocale}, texts)` for the catalog count of C-7: the same matcher and normalisation as `matchClaimTerms`, over the candidate terms only (the published vocabulary is not read). Terms are checked as `validateTypeRevision` checks them (`validateCandidateClaimTerms`: supported locales, text rule, 200 terms of 100 characters a locale, matchable, at least one term): a term the matcher cannot use is `validation.failed` (`termsByLocale.<locale>`), never dropped. Same limits as the matcher (100 texts, 20,000 characters). Rule `permissions [certification.type.edit]`, authenticated admin, refused in acting-as; the `system` actor takes the pair use case. Fault: `certification.unavailable`.
- **Not built (open).** The catalog consumer of `issuer-deactivated.v1` and `certification-type-deactivated.v1`, the admin mail on `relaxation-proposed.v1` (needs identity's list of key holders); proposer and decider display names (identity R-11); issuer rename and contact channels; refusing `destroyKey` for the platform subject; Persian mail text.
- **Recorded follow-ups (PR #400 review).** Hassan L1: `type.read` and the proposal views open admin change reasons in a Login as Seller session (only the expert-reference read refuses one); to be settled with identity's acting-as, as for slice 11. Mojtaba: an index on `seller_certification_submissions(issuer_id)` for the derecognition count, which today scans the approved certificates of the Market. Lock order in the registry units: the issuer (or type) row first, then its proposal.

### 14.10 Slice 13 as built, part 1 (claim basis policy; manufacturer basis in `ClaimRule`; `CatalogReferences`; 2026-10-18)
- **Split.** Part 1 is this list. Part 2 is `assertCategoriesRetirable` and the `platformCategoriesRetired` backstop (A12, B2, C-4). It waits for `catalog`'s move, merge and archive of a platform category, which does not exist yet. Migration `20261018150000_certification_claim_policies` already holds `retired_category_flags` and the partial index of A12.
- **Routes.** `certification/admin/claim-policies/{typeId}`:
  - `GET`: the default basis, the published rows and reason, a pending revision with its diff and actions, and the history (50).
  - `POST /revisions`: body `version` (0 before the first save), `rows` and `reason`.
  - `/relaxations/{proposalId}/approve`.
  - `/proposals/{proposalId}/reject` and `/withdraw`.
  - Routes take closed JSON bodies, need CSRF, and write under the version read. Status codes: invalid rows 422 (`claim-policy.revision-invalid` with `details.issues`; `manufacturer-basis-on-handling`, `category-unknown`); an unchanged revision 409 (`claim-policy.revision-unchanged`).
- **Keys.** The new `certification.claim-policy.view` is added to catalogue-moderator (seed 7) and viewer (seed 12). The protected `certification.claim-policy.edit` is in no default role.
- **Second admin (H1).** These revisions relax and wait for a second admin as a `claim-policy-revision` proposal:
  - a basis made less strict;
  - a removed row that is not `SELLER_OR_MANUFACTURER`;
  - an added row less strict than the type default.

  The proposer is the revision's author. While a proposal waits, every save is refused. A tightening revision is published at once.
- **Lock first.** Each write unit first locks the policy row under the version that was read. On the first save, creating the root is the lock. The unit then checks again: the published pointer, the type's published revision (it decided the classification) and the pending proposal.
- **Events and audit.** `claim-policy-changed.v1` (`policyId`, `revisionId`, `typeId`) is sent on every publication; it has no consumer yet. The daily reconcile is the backstop. Audit actions: `certification.claim-policy.revised`, `.relaxation-requested` and `.relaxation-approved`. The reason is sealed per revision under `certification.registry-change.reason`.
- **S2 as built.** S2 returns every row of the published revision of each requested type. Matching on categories and handling happens in code, so S2 binds only the type codes. This replaces the design's category and handling arrays and needs sign-off from Mojtaba and Hassan.
- **Manufacturer basis in `ClaimRule`.** The checks run in this order:
  1. The requirement must be `SELLER_OR_MANUFACTURER` and the type must be `THIRD_PARTY_DOCUMENT`; otherwise the seller reason.
  2. `SEALED_ORIGINAL`; otherwise `handling-requires-seller`.
  3. The attestation; otherwise `attestation-missing`.
  4. A covering, valid product certificate; otherwise `not-covered`.

  Coverage follows these rules:
  - The seller basis wins when both hold.
  - Coverage matches the product revision (M3), and an entry narrowed to a variant never matches a query with no variant (L1).
  - The expiry is the earlier of the boundary stored at approval and the boundary in the Market's current zone.

  `evaluateClaims` reads product certificates only for queries that stop at `not-covered`. The reader answers none until slice 14 adds S3, so the manufacturer basis is never allowed today.
- **`CatalogReferences` (C-3).** Only `platformCategoriesExist` (active categories, at most 500 ids) is built. `catalog` binds it in a global module, so `certification` imports nothing of `catalog`. `publishedProductRevisions` and `variantsOf` come with slice 14.
- **Not built (open).** Part 2 (above). A `catalog` consumer of `claim-policy-changed.v1`. A Market switch that keeps `SELLER_OR_MANUFACTURER` off in AU until the halal authority agrees (cto). Admin display names (identity R-11).
- **Before slice 14 (PR #412 review).**
  - A `catalog` consumer of `claim-policy-changed.v1` is a hard precondition for slice 14. Once the manufacturer basis can allow a tag, a relaxing or tightening policy must re-ask the affected tags without waiting for the daily reconcile.
  - Slice 14 adds `typeCode` to `ProductCertificationView`, and `bestCovering` filters on it, so a certificate of another type never covers a query (Hassan L2).
  - Decide which type revision a manufacturer decision records: today it is the type's published revision at evaluation (I1).
- **Rows of a published or proposed revision are closed (Hassan L1).** The trigger `claim_policy_rows_revision_open` refuses a row whose revision is already a policy's published revision or a pending or decided `claim-policy-revision` proposal. `addRevision` writes the rows in the same unit before the pointer moves or the proposal is inserted.
- **S2 bound.** The reader refuses a type that returns more than `MAX_POLICY_ROWS` (304) rows, so the whole batch is `unavailable` (fail closed). The worst case per call is 100 type codes × 304 rows, about 30k rows (data design 7.3).

### 14.11 Slice 14 as built, part 1 (manufacturer certificate; S3; catalog re-ask by type; 2026-10-18)
- **Split.** Part 1 is this list. Part 2 (slice 15) adds:
  - the protected revoke key;
  - suspend, revoke and the expiry job, with their events;
  - `catalog` consumers for `-suspended`, `-revoked` and `-expired`;
  - expiry warnings;
  - documents and review checks.

  Until then a type whose revision `requiresDocument` refuses submission (`certificate.incomplete`, fail closed). The AU halal types do require documents.
- **Market switch.** `certification.manufacturerBasisEnabled` (AU false, ZZ true; `config/markets/README.md`). Off, `SELLER_OR_MANUFACTURER` is read as `SELLER_REQUIRED` and S3 is not read.
- **Routes.** `certification/admin/product-certificates`:
  - `GET /` (status, typeId, limit ≤100, offset ≤10000) and `GET /{id}`: view key. Neither ever shows the number.
  - `GET /{id}/review`: approve key, no acting-as. It opens the number.
  - `POST /`: edit key. Takes an active `THIRD_PARTY_DOCUMENT` type.
  - `PUT /{id}/draft`, `POST /{id}/submit`: edit key.
  - `POST /{id}/approve`, `/reject`: approve key.

  All routes need an admin session, CSRF, closed bodies and the version read.
- **Keys.** `certification.product-certificate.view` is added to catalogue-moderator (seed 8), certification-reviewer (seed 4) and viewer (seed 13). The protected `.edit` and `.approve` keys are in no default role.
- **Aggregate.** The root keeps the draft and its coverage. Insert-only revisions keep coverage, editors and the decision.
  - Coverage is a product, or up to 100 of its variants.
  - The server records the product's current published revision; the client never sends it (M3).
  - Submit refuses a draft whose product revision or variants have since moved (`product-revision-changed`, `variant-unknown`).
  - The certificate number is sealed under the Market's platform subject. The revision stores a keyed content hash.
- **Another person.** Approve and reject both refuse the record's creator, every admin who edited the draft of the revision, and its submitter (`approval.same-admin`).
  - Draft editors persist across a rejection and are cleared only on approval.
  - A reject takes a reason from the Market's review reasons with the `declined` outcome.
- **Lock first.** Each write first locks the root under the version read. The unit then takes `FOR SHARE` on the type and the issuer (`certification.share-type`, `certification.share-issuer`) and re-checks:
  - the pending revision is the one reviewed;
  - the type is active and its published revision is unchanged since submission;
  - the issuer is active and the expiry is ahead.
- **Validity boundary.** It is stored on the decision and on the root at approval, measured in the Market zone (no usable zone means `access.unavailable`).
- **Events.** On approval the decision emits `product-certification-approved.v1` (first approval) or `product-certification-coverage-changed.v1`. The second carries `typeId`, an addition to the design.
- **Audit.** Actions: `certification.product-certificate.recorded`, `.edited`, `.approved`, `.rejected`.
- **I1.** The revision records the type revision in force at submission. A manufacturer decision and its badge name that revision, not the type's current one.
- **S3 (`certification.manufacturer-basis`).** One statement per batch returns the approved, unexpired revisions covering (product, product revision), with their type code.
  - Variant matching happens in code (L1): a narrowed entry never matches a query with no variant.
  - `bestCovering` filters on `typeCode` (Hassan L2).
  - A withdrawn revision, or one with no boundary, never covers.
- **`CatalogReferences`.** `publishedProductRevisions` and `variantsOf` are now built, batched by product and revision. `catalog` implements them.
- **Catalog re-ask by type.** `catalog` now consumes three events and queues a type-wide request (`claim-policy-changed`, `product-certification-approved`, `product-certification-coverage-changed`; migration `20261018171000_catalog_type_reevaluation`):
  - `claim-policy-changed.v1`;
  - `product-certification-approved.v1`;
  - `product-certification-coverage-changed.v1`.

  The job resolves the type code through the facade (`CertificationTypeView.typeId`, new). Unavailable leaves the request pending; an unknown type settles it. The job then re-asks every live tag of that type, using the index `offer_tags_market_id_type_code_offer_id_idx`. This is a superset of the design's selection: one request holds one subject. Narrowing it needs a second subject column (open).
- **Migrations.** `20261018170000_certification_product_certifications` and `20261018171000_catalog_type_reevaluation`, each with `down.sql`. The draft coverage grant is SELECT, INSERT and DELETE (no UPDATE).
- **Open.** Sign-off from Mojtaba (index, grants, S3) and from Hassan (CERT path). Part 2 above. AU's switch stays off.
- **Fix round for PR #413 (reviews of Mojtaba and Hassan; 2026-10-18).**
  - Number read audited (Hassan M1). Every successful review read writes one `certification.product-certificate.number-viewed` row, in its own unit after the numbers are opened. The row's `after` holds the `revisionIds` of the revisions whose numbers were shown, never a number. The read answers only once the row is committed.
  - Coverage change (Hassan M2). Its handler writes two requests in one `runOnce` unit:
    - the new cause `product-certification-coverage-recheck` on the certificate's own tags: an ending cause, selected by `certificate_id` and marked `rechecking` first;
    - the type request.

    The type request is skipped while an identical pending one (same cause and type) has not started; a started one does not count. The request unique becomes `(market_id, source_event_id, cause)`.
  - S3 reads the boundary stored at approval (Hassan L1), as timestamptz text with its offset. The functions of ADR-0030 allow no `to_char`. It is no longer recomputed from the date and zone.
  - Ending and type causes never overlap (Hassan L2), checked by a unit test.
  - Tests (Hassan L3): reject refused for the creator, an editor and the submitter; approve refused for a submitter who never saved; S3 never covers through a pending or superseded revision.
  - Turning `manufacturerBasisEnabled` off needs a type re-ask, or the daily reconciliation removes the tags (Hassan L4; `config/markets/README.md`).
  - New index `(market_id, revision_id, type_id)` on `product_revision_coverage` (Mojtaba F1), with a plan test.
  - Whitespace-only schema hunks reverted (F2). Data design 3.15, 3.16, 7.3 and 8 updated to as built (F3).
- **Second fix round for PR #413 (2026-10-18).**
  - Mojtaba N1: the widened unique is `NULLS NOT DISTINCT`.
  - Hassan N1: a type request is skipped only when the identical pending, unstarted request was written strictly after the new event's `occurredAt`. An older one may already be on its first page, read from the state before the event. The handler takes `occurredAt` from the envelope.
  - The F2 leftover (`CertificationRelaxationProposal`) is reverted.
  - Data design 8 now says draft editors are removed at approval. Catalog data design 3.18 lists the recheck cause and the new unique.
  - Open (Mojtaba): S3 reads the boundary as `timestamptz::text`, which assumes ISO DateStyle (as `expiry_date::text` does) because ADR-0030 allows no `to_char`. Pinning DateStyle for the API role, or an allow-list amendment, is a follow-up.

### 14.12 Slice 15 as built, part 1 (manufacturer certificate lifecycle; Offer owner warnings; 2026-10-18)

Slice 14 part 2 is split in two PRs. This one is the lifecycle. Documents and review checks for manufacturer certificates (reusing the seller path) follow in the next PR. Until then a type that requires documents (AU halal) still refuses a manufacturer submission.

- **Key.** `certification.product-certificate.revoke` (platform, protected), registered with no default role, so the role seed version is unchanged.
- **Suspend and revoke** (3.4 rows 6 and 8; admin routes `POST /certification/admin/product-certificates/:id/suspend` and `/revoke`, key `.revoke`). The body holds `version`, `reasonCode` and an optional `reasonText`.
  - The reason comes from the checked-in review policy. Suspend needs a reason with the new outcome `suspended`. AU adds `under-investigation` and gives `suspended` to `not-confirmed-by-issuer` and `withdrawn-by-issuer`. ZZ mirrors this.
  - The note is sealed under the Market subject key (field `certification.product-certification.history-note`) before the unit.
  - Unit order: lock the record (version first), check the refusal, write the guarded transition and a history row, write the audit row (`.suspended` or `.revoked`; `noteGiven` only, never the text), then the outbox event.
  - Revoke works from `approved` or `suspended`. Suspend and revoke both withdraw a pending revision, writing a `withdrawn` decision with no decider (Hassan L1); the audit row names it as `withdrawnRevisionId`.
  - An approval is refused while the record is suspended (`certificate.suspended`, 409; Hassan L1). A suspension ends only through reinstate, with its guards; a revision submitted while suspended waits for that.
- **Reinstate** (3.4 row 7; `POST …/:id/reinstate`, key `.approve`) is a use case of its own, recorded as `.reinstated`. It is refused:
  - for the author or an editor of the approved revision (`approval.same-admin`);
  - when the issuer is neither `active` nor `closed-to-new`, or is of another type (`issuer.not-active`). An issuer `closed-to-new` for the same type is accepted, as S3 accepts it (Hassan I1);
  - after the claim boundary;
  - when the record is not suspended.

  It takes `FOR SHARE` on the type and issuer rows. It emits `product-certification-approved.v1`, so catalog re-asks by type.
- **History read** (`GET …/:id/history`, key `.view`): newest first, at most 200 rows, `noteGiven` only. A read of the note text (audited) is not built.
- **Expiry job.** `certification.expire-product-certificates` (system) is the second half of the existing expiry-and-warnings job, after the seller half. A failure of one half no longer skips the other; the job throws at the end.
  - Only `approved` records expire; a suspended record is left alone.
  - The boundary is the earlier of the one stored at approval and the date in the current Market zone (2.4 rule 3). When the Market zone is not usable, only the stored boundaries count.
  - Warnings at the configured thresholds use `expiry_warnings` with version kind `product-revision`, then `product-certification-expiry-warning-due.v1`. The payload gains `typeId`.
  - The output reports `marketZoneMissing`. A run that stops at its page cap logs `certification.expiry-and-warnings.products-capped` as a warning (Hassan L2).
  - The root's `approved_boundary_at` is written at approval only when the approved revision's type revision requires an expiry; the decision row keeps its boundary either way (Hassan L2, Mojtaba F1 option A). A record whose type has no expiry is never in the job's window. The admin view's `approvedBoundaryAt` reads the approved revision's decision.
- **Events** `product-certification-suspended.v1`, `-revoked.v1` and `-expired.v1` (ids and `typeId`), plus the warning above. Audit actions `.suspended`, `.reinstated`, `.revoked` and `.expired` (system).
- **Catalog consumers.** Three subscriptions `catalog.reevaluate-on-product-certification-suspended`, `-revoked` and `-expired` write ending causes. These select the tags by `certificate_id` and mark them `rechecking` before the re-ask. The causes stay disjoint from the type causes (unit test). Migration `20261018210000_catalog_product_certification_endings` swaps the cause CHECK (`NOT VALID` then `VALIDATE`), with `down.sql`.
- **C-6 in `catalog`** (8.3). The handler sends nothing (Hassan M1, Mojtaba N2).
  - `catalog.warn-offer-owners-of-expiry` (system) consumes the warning event. In its `runOnce` unit it reads the live manufacturer-kind tags naming the certificate, grouped by seller and type, with the count and the earliest `valid_until`, for at most 200 owners (a larger set is logged as `capped`, a warning). It writes one pending row per owner whose badge is still valid into `catalog.offer_owner_notices` (data design 3.27; migration `20261018220000_catalog_offer_owner_notices`).
  - The job `catalog.send-offer-owner-notices` (system, every minute, at most 20 notices and 90 s per run) checks the Market zone first: one that is not a usable IANA id sends nothing and fails the run (Hassan I2). Each notice is then handled alone: the address from `identity.contactEmailOf` (seller owner), one plain-text mail outside any unit, then a unit marks that row `sent`.
  - A badge past its validity, or an owner with no address, is `skipped` with the outcome. A failed address read or send defers only that row (5, 10, 20, 40 minutes); the fifth failure marks it `failed` (an error log). The next owners go on. Only a crash between a send and its marker mails that one owner again.
  - The mail names the type, the number of Offers and the last valid day in the Market zone; no id, number or issuer. The words are working texts for Reza.
- **No certification migration.** History, decisions, `expiry_warnings` and their grants already exist.
- **Open.**
  - Sign-off from Mojtaba (migration) and Hassan (CERT path, admin routes).
  - The CERT-45 system suspend on `productMaterialContentChanged` (8.1, request C-2) is not built.
  - The same root-boundary fix for `seller_certifications` (a seller certificate whose type does not require an expiry still stores the root boundary) is a follow-up; the seller path is unchanged here.
  - Purge of settled `offer_owner_notices` rows (as 3.18, no DELETE grant yet).
  - Part 2: documents and review checks (14.13).

### 14.13 Slice 15 as built, part 2 (manufacturer certificate files and review checks; 2026-10-18)

A type that requires a document (AU halal) can now take a manufacturer submission. The seller path's intake, storage and check shape are reused; no new upload handling.

- **Files** (3.4 row 1; `POST /certification/admin/product-certificates/:id/documents` with `{version, data}`, and `DELETE …/:id/documents/:documentId?version=N`; key `.edit`, not acting-as).
  - The intake is `SharpDocumentIntake` (JPEG, PNG, PDF; 10 MiB; 10 files a draft; `request.throttled` when its queue is full). The route gets the larger raw body limit of the seller file route.
  - A file is an `uploaded_documents` row of purpose `product-certificate` with no owner, `clean` at once (no scanner yet), encrypted with its own data key wrapped under the Market's platform subject (`PlatformSubjectDocumentVault`).
  - Each upload or removal locks the root under the version read (the version moves) and records the admin as an editor of the draft, so an uploader never approves that revision (AC 20).
  - Removing a file no revision holds deletes the row and, after the commit, its object; a file a revision holds only leaves the draft.
  - Reviewer download stays off: there is no route that returns the bytes.
- **Submit** refuses `certificate.incomplete` while the type requires a document and the draft has none. The draft's files are copied into `product_revision_documents` (sealed); the content hash gains the files' SHA-256 (`PRODUCT_CONTENT_SCHEMA_VERSION` 2). A pending revision blocks every file change.
- **Checks** (3.4 row 3; `POST …/:id/checks` with `{version, revisionId, checkCode, result}`; key `.approve`). The code must be one of the Market's checks for `THIRD_PARTY_DOCUMENT`. The creator and every editor or submitter of the revision are refused (`approval.same-admin`). A new result adds a row; the latest per code counts. Lock-first, so the version moves (the seller path's checks leave the version alone). Audit `.check-recorded`.
- **Approve** also refuses `certificate.incomplete` (no sealed file where the type requires one) and `review.checks-incomplete` (422, the open required codes in `details.fields`) until every required check is `done` or `not-applicable`. The review read lists the Market's checks (`reviewChecks`); the views list each revision's files and latest checks.
- **Audit** `.document-added`, `.document-removed` (`deleted`), `.check-recorded` (`result`).
- **Migration** `20261018230100_certification_product_documents` (data design 3.16 as built), with `down.sql`.
- **Open.**
  - Sign-off from Mojtaba (migration) and Hassan (upload path, CERT path).
  - No per-admin upload rate limit: the key is protected, a draft holds at most 10 files and the intake queue throttles. Hassan to confirm.
  - Issuer confirmation and scope reading for a manufacturer revision are not required at approval; only the Market's review checks are.
  - The certificate type move before the retirement of slice 13 part 2 is unchanged.
  - Follow-ups from the PR #420 review: a per-account upload limit, so remove-and-upload cannot keep the intake queue full for sellers (Hassan L1); a database trigger refusing a check by the root's author or a revision editor (Hassan L2).

### 14.14 Slice 13 as built, part 2 (retired platform categories; 2026-11-05)

Request C-4 of `catalog` (categories package C4: move, merge, archive), per 3.7, 8.1 and data design A12. No migration: `retired_category_flags` and the partial index of A12 are in `20261018150000_certification_claim_policies`.

- **`assertCategoriesRetirable(ctx, categoryIds)`** (pair: `certification.assert-categories-retirable`, rule `anonymous`; `-system`, rule `system`). 1 to 5000 distinct ids; an empty, malformed or larger call is `validation.failed` whole (an empty call is a caller's bug, never "nothing to check"). A move passes the moved subtree and its old ancestors that are not ancestors after the move; a merge, the source and its ancestors that are not the target's; an archive, the category and each ancestor that some product on it leaves (one its remaining live categories are not under; review of #712, M1). Each also passes the `merged` categories whose products resolve to an id it passes (H1). The repository refuses more than 5000 ids too. Refused with `category.referenced-by-policy` and the sorted type codes while a `NOT_APPLICABLE` or `SELLER_REQUIRED` category row of a policy's published revision, or of the proposed revision of a `pending` `claim-policy-revision` relaxation, names an id. `SELLER_OR_MANUFACTURER` rows, older revisions, withdrawn or decided proposals, handling rows and other Markets never block. Its own read-only unit; a fault is `certification.unavailable`, and `catalog` refuses its change (fail closed). Not exposed over HTTP.
- **`platformCategoriesRetired(ctx, categoryIds)`** (`certification.platform-categories-retired`, rule `system`): the backstop for `catalog`'s own handler of its move, merge and archive events, called outside that handler's unit, with the ids the check cleared (for a move, the ids that left the moved products' paths). One read-write unit: every id that a published or pending row names (any basis) gets a flag (`INSERT … ON CONFLICT DO NOTHING`), and each new flag one system audit row: `certification.retired-category.flagged-relaxing` when a relaxing row names it (projected as a security event, `s2`, so the admins are alerted), `certification.retired-category.flagged` otherwise. Never rewrites a row. Answers `{ flagged, relaxing }`; a repeat flags and writes nothing. A fault is `certification.unavailable`; the handler retries. Known window (review of #707): the backstop detects and alerts, it does not prevent. A policy save whose own `CatalogReferences` check ran before the change, and whose commit lands after the backstop's read, names a category with no flag; the claim relaxes until an admin acts. Merge and archive are terminal, so a category is reported once and its flag is never cleared; a moved category can be reported again, and a repeat flags nothing.
- **Open.** The policy page does not show flags yet (data design 3.14: join published rows to the flags; clearing a flag is an admin action with its own key). Hassan reviews (CERT-* path).

### 14.15 Seller certificate pages, PR 1 as built (the seller's own read for the status page; 2026-11-27)

The server part of the seller panel's certificate pages (owner's «ساخت» of 27 Nov 2026; seller pages design section 13). No migration, no new route, no new key: `own-certificates.read`, `own-certificate.read` and `certification-types.read-for-seller` answer more. Write answers (create, save, upload, submit) keep the plain summary.

- **List and read rows** add `issuerName` (the approved submission's issuer, else the newest submission's, else the draft's; a `draft` always shows the draft's), `validUntil` (the approved submission's expiry date; null without one and after a revoke), `renewalSubmitBy` (`renewalSubmitBy()` of the expiry mail, 5.1), `daysLeft` (`daysLeftAt` in `domain/expiry.ts`: whole local days to `validUntil` in the approval zone of the decision row; without a usable zone counted back from the stored boundary; 0 on the last day, negative after) and `bannerTone` (`info` from the first threshold of the Market's `expiryWarningThresholdsDays`, `attention` from any later one, `critical` on the last day and once expired; for `approved-expiring` and `expired` only). `approved-expiring` (3.3) now starts at the Market's first (largest) threshold on the local day of the job's warning (`warningStart` in the approval zone), no longer at a fixed 30 days; `StoredCertificate` carries `approvedZone` for it. Display only; the claim stays `evaluateClaims`'.
- **Read** adds `decision` (`changes-requested` or `declined` of the newest submission for `changes-needed`, `declined` and `approved-renewal-changes-needed`; `revoked` from the record's history row): reason code, the Market's label and `nextStep` key (null once the code left the list), the reviewer's text to the seller (ux DG5 "The seller will read this.", decrypted under the seller's key outside the unit; null once the key is erased, and a key service that fails makes the read `access.unavailable`; both logged with ids only) and `decidedAt`. Labels and next steps are looked up for the decision's own outcome (`reasonFor`). A revoke's note is the admin's (14.8) and never reaches the seller. `history`: at most 20 lines, newest first, from the newest 10 submissions (submitted, submitted again, renewal submitted and each decision) and the record's `expired` and `revoked` changes; event, reason label and time only: never an actor, an account or a note. `inForce`: the approved submission's issuer, number (decrypted), dates and approval time, beside a renewal or correction; null without an approval and after a revoke.
- **Options** add `documentLimits` (`mediaTypes`, `maxBytes`, `maxFiles`, `maxPdfPages`, `draftQuotaBytes`) from the intake's own constants, so the panel names no number of its own.
- **Reads.** `SellerCertificateRepository.viewFacts` reads, for a page, one statement for the approved and newest submissions (primary key and the `(market_id, seller_certification_id, submission_no)` unique key) and one for the draft issuers' names; the detail read adds the newest 10 submissions and the history rows `expired`/`revoked` (index `(market_id, seller_certification_id, occurred_at)`); a detail call takes exactly one record. Every statement filters by the seller id. Covered in `test/db/certification-seller-certificate.db-spec.ts` (both Markets, another seller and another Market get nothing).
- **Future (register `docs/future-enhancements/items/`):** AI help card under Documents (CS7), "What you can't offer yet" card, server-made previews of files, reordering files, HEIC, the acting-as banner, several files and a note on "My issuer isn't listed", "Used {used} of {quota}", the "Step n of m" counter; from the reviews: different warning thresholds for the ZZ fixture (expiry job tests), the admin revoke dialog's note hint.

### 14.3 Spikes (run, not merged)
| # | Spike |
|---|---|
| 1 | Local S3-compatible servers against the Object Lock and versioning criterion: maintained, pinned by digest, not MinIO (Hossein; Ali reviews; feeds ADR-0029) |
| 2 | Scanner and sandbox: throughput, memory, the caps of 9.3 and HEIC support on the minimum Node version (Hossein; Kazem for the daemon; feeds ADR-0029) |
| 3 | The three statements of 4.2 at 100 queries on a seeded volume, with Mojtaba |

## 15. Dependencies (rulings of Ali, 2026-10-07; for the owner's bundled list)
| Need | Standard library? | Ruling |
|---|---|---|
| S3-compatible client | No | `@aws-sdk/client-s3`, imported only in `platform/storage`; a boundary rule fails the build elsewhere |
| Local S3 server with Object Lock | No | Chosen by spike 1: maintained, pinned by digest, not MinIO; recorded in ADR-0029 |
| Malware scanner | No | A self-hosted scanner daemon only (no external scanning service), as a compose service and a production service per Region Stack, behind `MalwareScanner`; Kazem owns signature updates and memory |
| PDF inspection and rasterising; image decode and re-encode | No | A PDF renderer and an image library, each run as a separate process with no network; permissive or LGPL licences, never AGPL. The image library is shared with `catalog`'s photo pipeline (board 15 item 6) |
| HEIC/HEIF decoding | No | Only if spike 2 finds a decoder that meets the row above (licences incl. HEVC); otherwise HEIC is refused with "convert to JPEG" (Hadi's copy) |
| File type detection | Partly | Magic-byte checks in our code; a package only if the spike shows a need |
| Separate cookieless origin | Infrastructure | Not for `certification` (T5 ruling); required before `catalog`'s public photos, decided in ADR-0029 |
| Envelope encryption of bytes | Yes (`node:crypto`) | No package; `SubjectKeyService` extension (P-1) |
| SQL parser for the raw-read statement check (ADR-0030 decisions 4 and 6) | No | `libpg-query` 17.7.4, exact pin, MIT, the PostgreSQL parser as WASM, no install script, one dependency (`@pgsql/types`); a runtime dependency of `apps/api`, imported only by the checker in `platform/persistence/raw-reads/`; pinned to the server major (`postgres:17`). Ruling of Ali, 2026-10-09; for the owner's approval. `pgsql-ast-parser` rejected: a hand-written grammar can read a statement differently from the server |

## 16. Hand-offs

### 16.1 For Mojtaba (`docs/design/data/certification.md`)
Schema `certification`. Tables per aggregate root of 2.1 and their children; `outbox`, `inbox`;
warning markers; upload quota counters. Decisions that are his: submissions and revisions as rows
with encrypted content (V1 columns of ADR-0009 decision 2); the partial unique index for T1
(one non-terminal certificate per Market, seller, type); unique (Market, type, code) for types and
the issuer uniqueness rule; the three single statements of 4.2 and their indexes (seller and type;
policy rows by selector; coverage by product and variant); the job's selection index (boundary
instant); the immutable-history trigger pattern; grants (no `DELETE` except drafts, documents in
the draft area and quota rows). Every root has `version`; children's foreign keys include
`market_id` (PM6). Inputs: the stored boundary instants (T2), the editor set of a manufacturer
revision (3.4).

**Changes from the 2026-10-07 review that `data/certification.md` must carry** (he is writing it
now; not edited by this document):
1. Coverage rows carry the covered `product_revision_id` (M3); the coverage index serves (product,
   product revision, variant), and a variant-narrowed entry is distinct from a whole-product one
   (L1).
2. No `UPDATE` and no `DELETE` on submissions, decision rows, status history, review checks and
   issuer confirmations, by grant and by trigger (M6); a submission's status is its latest
   decision row; review checks are rows, latest per (submission, check code) wins.
3. Type revisions, policy revisions and issuer reactivations have a `pending` state with author
   and approver columns and a check that they differ (H1); the published pointer moves only on
   approval.
4. `verificationMode` immutable per type: a trigger or a column on the type root, not the revision
   (H1).
5. A `DELETE` grant on the two HMAC index tables for the erasure handler only (L4).
6. The document row stores the hash recorded at `clean` (M7) and draft objects are encrypted:
   the wrapped data key is stored for draft documents too.
7. A per-seller draft storage quota of 200 MiB (5.1) beside the upload counters.
8. The policy row selector check: `SELLER_OR_MANUFACTURER` only with a category selector (M1).
9. The fixed zone read of S-1 (`approvedSellerZones`) replaces `sellerSummaries` in the seller-basis statement inputs.
10. `DELETE` of a never-submitted certificate record with its draft and draft documents
    (`own-certificate.delete-draft`, 3.1); refused by a check when any submission exists.
Answers to data design section 13 (2026-10-07): Q-C1 confirmed (11). Q-C2: no delete use case for
a manufacturer draft; the record stays as admin data and its never-submitted draft files are removed
by `purge-drafts` (8.6) after the retention value, like seller drafts. Q-C5: out of scope (19.2 item
14). Q-C6: previews rendered into the draft area (encrypted like the draft, M7) and copied at
promotion under the same lock as their document. Q-C7: confirmed, the aggregate refuses mixing
(2.1). Q-C8: renewals first, then FIFO by submission instant (7.2). Q-C9: yes on all three (3.7).
Q-C10: fixed in 3.6. Correction for data design section 16: the rule is the strictest of all
matching rows, the type default **only when no row matches** (4.2 step 3, 19.2 item 12), not "rows
and the default".
11. Relaxation proposals (7.6): one pending per subject (partial unique index), proposer and
    decider columns, state; the optional change reason (≤ 500 characters) on policy revisions, type
    revisions and reactivation proposals only, never in the audit row (3.7; Ali, 2026-10-08). The
    data design's remark that the reason is "the one free-text value in a `certification` audit
    row" (its 3.19) is withdrawn; L5 is decided: a per-reason
    subject key (3.7; data design CE8).

### 16.2 For Reza (`docs/modules/certification/ux.md`)
The screens of brief s12. From the API: the status codes of 3.3; refusal codes (`file.*` of 3.8,
`issuer.not-active`, `certificate.already-expired`, `review.not-current-submission`,
`review.checks-missing`, `review.issuer-not-accepting`, `review.not-another-person`,
`seller.zone-missing`, `type.inactive`, `certificate.exists-for-type`); per action `allowed` and a
denial code (the pattern of ID 8.6 row 6); the warning before an edit withdraws a submission;
`submitBy` dates; the zone named next to every seller time (SL 14.3 Reza 11); badge data (4.5);
reviewer page parts of brief s4 b; AI states of 13. The "Certificate type" column of the sellers
list is composed by the panel from `sellerCertificateOverview` (the `sellers` module cannot import
this one). The "products affected by new claim terms" count before a type save comes from a
`catalog` admin endpoint the panel calls (request C-7).

**Changes from the 2026-10-07 review that `ux.md` must carry** (Reza is writing it now; not edited by
this document):
1. New refusal codes: `category.referenced-by-policy` (catalog's category pages show the types to
   fix first, B2), `review.second-admin-required` (relaxing type or policy revisions, type and issuer
   reactivation, H1), `access.acting-as-refused` on every seller certificate action (M5),
   `file.polyglot` and, unless spike 2 succeeds, `file.heic-not-supported` with Hadi's "convert to
   JPEG" copy.
2. Admin screens for a `pending` relaxation: who asked, what relaxes, approve by another admin;
   the type form shows `verificationMode` read-only after creation.
3. The policy page shows flagged rows on retired categories.
4. Upload limits shown to the seller: 10 MiB per file, 10 files, 20 pages, 40 megapixels, 200 MiB of
   drafts per seller (5.1).
5. Review checks show the latest result per check, with earlier results as history (M6).
6. Manufacturer coverage shows the product revision each entry covers and a "product changed since
   approval" state (M3).
7. Duplicate hint (Hassan C3; ux.md open point 6 and the `review.duplicate.*` keys): per match the
   kind, the other seller's public store name (or "not yet approved") and a link to that certificate,
   not a count only; a note that opening it is recorded (like `review.doc.recorded`); the hint never
   appears on any seller screen. API need 7 "duplicate hints (counts and ids)" becomes per match:
   kind, other certificate id, public store name.
8. API needs answered: queue store name (7.2; open point 5), delete a never-submitted draft (3.1,
   7.2; API need 4: keep "Delete draft"), relaxation proposals (7.6) with `review.proposal-pending`.

## 17. ADRs needed
| ADR | Status | Order |
|---|---|---|
| ADR-0028 "Certification claim contract amendments" | Drafted with this design, Proposed | Accepted before `catalog`'s G2 (board 13 item 1) |
| No ADR for the access rule of 7.4 | Confirmed by Ali 2026-10-07 | Before slice 1 |
| ADR-0029 "Object storage and file intake" (local server, Object Lock and its fallback, draft lifecycle, lock period at promotion, scanner, sandbox and caps, HEIC, T5 conditions, the cookieless origin for `catalog`, T6) | To be written by Ali; spikes 1 and 2 by Hossein; Kazem for operations; Hassan reviews. It amends ADR-0016 | Accepted before slice 3; its intake parts before slice 4 |
| ADR 3 of ADR-0019 (provider) | Existing plan | Before slice 16 |
| ADR-0026 (admin-editable Market settings) | Accepted by the owner 2026-10-07 (its decision 9: types, issuers, policies and the Market `defaultTimezone` are never settings; ADR-0028 relates to it) | Before any AI capability is switched on |

## 18. Requests to other modules
No port, facade or event of another module is changed by this document.

| # | To | Request | By slice |
|---|---|---|---|
| I-1 | `identity` (mini-review, board 13 item 4) | Allow-list entries of 7.2 (N = allow) for a seller not yet approved or rejected | 5 |
| I-2 | `identity` | Reuse R-4 (contact point) and R-11 (admin display names) accepted for `sellers` | 7 |
| I-3 | `identity` | Seed the default admin role "Certification Reviewer" and map the keys of 7.1 to default roles (R10) | 7 |
| S-1 | `sellers` | **New (B1):** one fixed read of sellers' non-provisional zones by id, whose answer does not depend on the caller (an `anonymous` and `system` pair returning only `{ zone, addressZone }` of the approved revision, or nothing; the pair of zones added 2026-10-08), for `evaluateClaims`. Named `approvedSellerZones` and designed in `sellers` 7.1a; merged by PR #62. `sellerSummaries` (provisional to system and authenticated callers) stays for the guards and the job; `reviewerBusinessDetails` as approved | 1, 7 |
| S-1 note | `sellers` | S-1 changed `sellers`' facade, so it needed its own mini-review (`sellers` mini-review 19; Mohammad drafted, Ali and Hassan reviewed). Closed: PR #62; follow-up FU-2 applied in 4.2 step 1 and rule 2 | Done |
| S-2 | `sellers` | Replace the claim group of the slug data file by the `ClaimGuard` port once `platform/ai` part 1 declares it (SL 3.5 "later supplied by the port") | After 16 |
| C-1 | `catalog` | Apply ADR-0028: query from the storable Offer state with the product revision id (M3), every platform path, attestation flag; ask on every entry path of d5 incl. Offer reactivated or unsuspended, variant added, tag re-enabled (M9); refuse the save when `matchClaimTerms` fails (M8); accept a decision only with equal `inputs` under the Offer version; copies restrict only; tag copy keeps certificate, version and issuer ids | Its tag slice |
| C-2 | `catalog` | Publish `catalog.product-material-content-changed.v1`; its own handler calls `productMaterialContentChanged` (ADR-0028 d6, d9) | Before 15 |
| C-3 | `catalog` | Implement `CatalogReferences` (8.2), incl. `publishedProductRevisions` | Before 13 |
| C-4 | `catalog` | **Changed (B2):** its move, merge and archive of a platform category call `assertCategoriesRetirable` first and are refused on a refusal or an error (`category.referenced-by-policy`); in its unit it marks the affected tags `rechecking` and reopens each product's fan-out request, so the job re-asks them; after the commit its handler calls `platformCategoriesRetired` (backstop) | Before 13 |
| C-5 | `catalog` | Consume 8.3 events; derecognition by issuer id from the tag copy; the daily reconciliation run over both bases and suspended tags (ADR-0028 d10) | Its re-evaluation slice |
| C-6 | `catalog` | Warn Offer owners on `product-certification-expiry-warning-due` (CERT-45) | Before 15 |
| C-7 | `catalog` | An admin endpoint: number of published products whose text a proposed term list would match (catalog Q6) | Before 12 |
| C-8 | `catalog` (information for its G2; Hassan) | Moving a category under a parent named by a `SELLER_OR_MANUFACTURER` row eases the rule for its products: `catalog` treats the move as an entry path (ADR-0028 d5), re-asks the affected tags and audits the move | Its G2 |
| A-1 | `platform/ai` part 1 | Declare `ClaimGuard` (named exception, `MarketContext` only, error = claim); keep upload checks out of the AI file pipeline; field allow-lists of 13 | Before 16 |
| P-1 | Platform (`SubjectKeyService`) | A byte-oriented envelope operation (data key per object, wrapped by the subject key), if T6 A is accepted | Before 4 |
| O-1 | `ordering` (Phase 5 G1) | ADR-0028 d4 and d12: fresh `evaluateClaims` at purchase in the same request; snapshot copies decision and badge data | Its G1 |

## 19. Review record and open points

### 19.1 For the owner (Persian summary, through Hadi)
| # | Question, in plain words | Team recommendation | State |
|---|---|---|---|
| 1 | Does the "waiting for review" page of a certificate promise a review time? (brief s7, asked with the page text) | No promised time at launch; renewals first in the queue | **Decided by the owner 2026-10-07: no promise** |
| 2 | How long do we keep certificate files, unsent drafts and refused files, including files refused as malware? | Counsel decides; nothing is purged before the answer, and documents follow the legal retention first. Until counsel answers, a file refused as malware is never served, previewed or sent to AI (9.3) | Pending counsel |

Told, not asked: one certificate per type per seller at a time (T1); the manufacturer certificate is
suspended as a whole when a covered product's material content changes (ADR-0012 d3 as written; this
can take many Offers off the badge); renewals and corrections are reviewed the same way; a coverage
correction waits for the second person while the old coverage stays live (T3); AU issuers stay
"proposed" until the halal expert's list arrives, so no real certificate can be approved before it;
a platform category that a claim rule names cannot be moved, merged or archived until an admin moves
the rule (B2); easing a type or a claim rule needs a second admin (H1).

### 19.2 Team decisions at G2 and their rulings (Ali, Hassan; 2026-10-07)
| # | Point | Proposal | Ruling |
|---|---|---|---|
| 1 | T1 to T6 | The recommended options | Accepted. T2 subject to B1 (2.3). T4 with verification mode at two values and immutable per type (2.3, 3.6). T5 A for `certification` only, with the conditions of 9.4; origin B required before `catalog`'s public photos, in ADR-0029. T6 A with the lock period set at promotion from Market configuration, no bucket default before counsel (9.1, 9.4) |
| 2 | Re-activation of a `closed-to-new` issuer (not in the documents) | Allowed with a new expert reference; `derecognised` stays terminal | Accepted with a second admin (H1; 3.5) |
| 3 | Pending submissions naming an issuer that becomes `closed-to-new` (AC 19 left to G2) | Not approvable; the reviewer requests changes; renewals naming it refused at submit | Accepted |
| 4 | Renewal of an existing certificate of a type made inactive | Allowed (CERT-03 closes only new certificates) | Accepted |
| 5 | Policy rows on retired platform categories | (was: flagged through `platformCategoriesRetired`) | **Replaced (B2):** move, merge and archive refused while a `NOT_APPLICABLE` or `SELLER_REQUIRED` row names the category, until an admin moves the rows; `SELLER_OR_MANUFACTURER` rows only get stricter on lapse and stay flagged; backstop flagging kept (3.7, 8.1, C-4, ADR-0028 d5, d9) |
| 6 | 7.4 reading of ADR-0018 decision 4 | No ADR; `ClaimGuard` and `CatalogReferences` as named exceptions in the checked-in list | Accepted: no ADR-0018 amendment; both on the checked-in exceptions list with Hassan's review and a CI-enforced caller list (7.4) |
| 7 | Protected status of `type.edit`, `seller-certificate.revoke` | Protected | Accepted; `product-certificate.approve` protected too (7.1) |
| 8 | Numbers of 5.1 and 7.5; job cadence 15 minutes | Hassan sets | Set: 10 MiB per file, 10 files, 20 pages, 40 MP, plus 200 MiB of drafts per seller; 7.5 as proposed; job every 15 minutes |
| 9 | Manufacturer number and documents: confidential under a platform key | Hassan | Confidential under a platform key (10.1) |
| 10 | Snapshot keeps "verified with issuer" (ADR-0028 d12) | Yes | Accepted |
| 11 | New: are `requiresExpiry` to false and `defaultBasis` from `NOT_APPLICABLE` to `SELLER_REQUIRED` relaxations under H1? | Yes; this design treats them so (3.6) | Closed: both are relaxations (Ali; confirmed by Hassan) |
| 12 | New: the type default in M1 | Hassan's M1 reads "the strictest of all matching rows and the type default". Taken literally, `SELLER_OR_MANUFACTURER` could never result, since `defaultBasis` is never `SELLER_OR_MANUFACTURER` (brief s5, AC 4), and the manufacturer basis of ADR-0012 would be dead. Applied here: strictest of all matching rows (every path and handling together), the default when none match (4.2 step 3). Alternative: a `NOT_APPLICABLE` default always wins over rows | Closed: M1 as applied (Ali; confirmed by Hassan); ADR-0028 d1 restates the rule |
| 14 | Q-C5 (data design): correcting a wrong issuer confirmation | Out of scope until asked. Recommendation if asked: a new confirmation row with result `retracted` (latest wins, M6), by a reviewer, audited, with the issuer-confirmed event so `catalog` drops the flag; Hassan reviews | Open, deferred |
| 13 | Hadi's rulings (product owner) | — | CERT-23 several types: AND across types, OR across bases inside one type (CERT-46; 4.4). The claim-policy warning only warns, no blocking acknowledgement; the optional change reason is stored on the revision (3.7). ~~The audit row may store it.~~ Changed by Ali 2026-10-08 (`platform-audit.md` Q3): the audit row carries the revision id and `reasonGiven` only |

### 19.3 Reviews
| Reviewer | Result | Date |
|---|---|---|
| Ali (cto) | Accept with changes (B1, B2, S1, S2, S4, S5); changes applied (19.4). Re-review: **G2 yes**, conditional on Mojtaba's data design, Reza's `ux.md` and Hassan confirming items 11 and 12 (now confirmed); items 11 and 12 closed (both relaxations; M1 as applied). S-1 needs a separate `sellers` mini-review before slice 1 merges, not a G2 blocker | 2026-10-07 |
| Hassan (security-tester) | Accept with changes (H1, M1 to M9, L1 to L5); changes applied (19.4). Re-review: **accept with conditions C1 to C3, applied**; items 11 and 12 confirmed | 2026-10-07 |
| Hadi (product-owner) | Rulings of 19.2 item 13 | 2026-10-07 |
| Jafar (product-designer) | Accept with changes | 2026-10-07 |
| Mojtaba (database-designer) | Pending (data design; changes listed in 16.1) | |
| Reza (ui-ux-designer) | Pending (`ux.md`, brief s12; changes listed in 16.2) | |

### 19.4 Review record: where each change was applied
| Item | Change | Applied in |
|---|---|---|
| Spike 3 mini-review (2026-10-08; Hassan guardrail 3, Ali) | Seller-chosen zone: `approvedSellerZones` returns `{ zone, addressZone }`; the seller boundary is the earliest of three; a missing either zone is `seller-zone-missing`; test: a Sydney-address seller choosing `Australia/Broken_Hill` never gains 30 minutes | 2.3 T2 amendment, 2.4, 4.2 step 1 and rule 2, the facade table, S-1, 14.1 slice 1; ADR-0028 d8 |
| Ali B1 = Hassan M4 | Claim path zone: non-provisional only, one fixed caller-independent read; guards and job may keep provisional | 2.3 T2 ruling, 2.4, 3.2 rows 1 and 3, 4.2 step 1, 8.5, 8.6, 14.1 slice 1, S-1; ADR-0028 d8 |
| Ali B2 = Hassan M2 | Category move, merge, archive call `assertCategoriesRetirable`; refused while a row could relax on lapse; `SELLER_OR_MANUFACTURER` rows flagged | 3.7, 7.2, 8.1, 14.1 slice 13, C-4, 19.2 item 5; ADR-0028 d5, d9 |
| Hassan H1 | `verificationMode` immutable; relaxing type and policy revisions, type and issuer reactivation by a second admin with own audit rows | 2.1, 2.3 T4, 3.5, 3.6, 3.7, 7.1, 7.2, 11, slices 2, 12, 13; ADR-0028 Consequences |
| M1 | Strictest of all matching rows; `SELLER_OR_MANUFACTURER` only on a category selector | 2.1, 3.7, 4.2 step 3, slice 13; see 19.2 item 12 |
| M3 | Coverage records the product revision; `productRevisionId` in `ClaimQuery`; mismatch `not-covered` | 2.1, 3.4, 4.1, 4.2 step 6, 8.2, slice 14, C-1, C-3; ADR-0028 d1, d7 |
| M5 | Acting-as refused for every manage use case and issuer request, and when unsure | 7.2, slice 5 |
| M6 | No `UPDATE` on submissions, decisions, history, checks, confirmations; checks as rows | 3.2 rules 3 and 8, 11, slice 7, 16.1 |
| M7 | Draft bucket lifecycle; draft bytes encrypted; promote checks the clean hash | 2.1, 9.1, 9.2, 9.3, 10.1, slices 3 and 4 |
| M8 | Second matcher pass; every locale; slice 2 tests; catalog refuses on failure | 4.6, slice 2, C-1 |
| M9 | More entry paths | ADR-0028 d5; C-1 |
| L1 | Variant-narrowed coverage never matches `variantId = null` | 2.1, 4.2 step 6, slice 14 |
| L2 | Document owner, purpose and state at save-draft and submit | 2.1, 3.2 row 1, 7.2, slice 5 |
| L3 | CI check: anonymous pairs never over HTTP | 7.2, 7.4, slice 1 |
| L4 | HMAC index rows deleted on erasure | 10.2, slice 7, 16.1 |
| L5 | 150 DPI, 512 MiB, polyglots refused | 9.3, slice 4 |
| Ali S1 | "Relates to" ADR-0026 d9 | ADR-0028 header; 17 |
| Ali S2 | "Confirmed by cto 2026-10-07" | ADR-0028 Consequences; 7.4; 17 |
| Ali S4 | ADR-0026 status corrected (now Accepted by the owner, 2026-10-07) | 17 |
| Ali S5 | Object Lock fallback: production-only lock proven in staging, gap recorded, no fake lock | 9.2, slice 3 |
| Rulings | T1 to T6, items 2 to 10, numbers, dependencies, ADR-0029, owner question 2 | 19.2, 5.1, 7.5, 8.6, 9.4, 15, 17, 19.1 |
| ux.md API needs | Store name in queue rows; delete a never-submitted draft; relaxation proposal read shape | 7.2, 3.1, 7.6 |
| Ali re-review | ADR-0028 d1 restates the evaluation rule; ADR-0012 d2 amendment rephrased; items 11, 12 closed; S-1 mini-review | ADR-0028; 3.6; 19.2; 18 |
| Hassan C1 | An added row less strict than the type default is a relaxation | 3.7 |
| Hassan C2 | Removing claim terms or a locale is a relaxation | 3.6 |
| Hassan C3 | Duplicate hint: reviewer only, store name and checked link, recorded view, never to AI | 3.2 rule 6 |
| Hassan info | Category move under a `SELLER_OR_MANUFACTURER` parent is an entry path | C-8 |
| Hadi | CERT-23 meaning; warning only; optional change reason | 4.4, 3.7, 19.2 item 13 |
| Ali Q3 of `platform-audit.md` (2026-10-08) = Hassan L5 | Change reason on the revision (or reactivation proposal) only; the audit row carries its id and `reasonGiven`; all four reason sites; erasure residual decided before slice 2 | 3.7, 7.6, 11, 16.1 item 11, 19.2 item 13 |
| Data design Q-C1 to Q-C10 | Answered | 3.6, 11, 14.1 slice 5, 2.1, 7.2, 3.7, 16.1, 19.2 item 14 |
| Coordinator additions | Relaxation-proposal mail; what happens to the Offer and tag after expiry; ADR-0026 Accepted; Jafar's result | 12, 4.4, 17, 19.3 |

## 20. Follow-up changes
| File | Change | When, by whom |
|---|---|---|
| `docs/modules/certification/brief.md` | G2 row; change-log rows: slice 0; T1 to T6 outcomes; no `applies_to`, no `PLATFORM_AUDIT`; new admin role; section 12 table from Reza | With the G2 approval; Hadi |
| `docs/features/08-certifications.md` | Model sketch: drop `applies_to` and `PLATFORM_AUDIT` (T4), the seller-certificate state machine of 3.1 | Product track; Hadi |
| `docs/adr/0028-…` | Accept after Ali's and Hassan's review | Before `catalog`'s G2 |
| `docs/design/data/certification.md` | New, from 16.1, including its list of review changes | Mojtaba |
| `docs/modules/certification/ux.md` | New, from 16.2, including its list of review changes | Reza |
| `docs/adr/0029-…` (object storage and file intake) | New (17) | Ali; spikes by Hossein; Kazem; Hassan reviews |
| `docs/design/domain/sellers.md` | Request S-1 (fixed zone read), through `sellers`' mini-review | Done (PR #62) |
| `docs/design/domain/platform-foundations.md` | P-1, if accepted | Mohammad, with slice 4 |
| `claude/adr-0019-follow-ups.md` | Note: `evaluateClaims`, approve, decline, revoke, expiry and auto-approval of self-declaration are deterministic paths of ADR-0019 decision 10 | Mohammad, with the G2 record |
| `config/markets/AU.json`, `test/fixtures/markets/ZZ.json`, schema | 5.1 (shared files: own PR, announced) | Slices 2 to 9; Hossein |
| `.env.example` | Bucket names, scanner address, the index secret | Slices 3, 4, 7; shared-file PR |
| `docs/modules/README.md`, the board | G2 status; requests of 18; ADR-0029 for object storage and file intake (Proposed 2026-10-07) | Orchestrator |
