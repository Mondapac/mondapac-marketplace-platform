# certification: implementation notes

## Admin Inbox › System requests (area certification)

Built under speed mode from the System requests design (owner decisions of 15 Nov 2026); the
contract is in `docs/modules/system-requests/notes.md` ("Hooked areas").

- Reviewed edits: a **type revision** (`POST certification/admin/types/:typeId/revisions`) and a
  **claim-policy revision** (`POST certification/admin/claim-policies/:typeId/revisions`) that are
  published at their save. The save takes an optional `note` (required while the Market reviews
  area certification; 400 on `note` without it, and nothing is saved) and answers `request`
  (`{id, number}` or null). `GET` of a type and of a claim policy carry `review: {reviewed, risk}`.
- Not reviewed: a relaxing save (it already waits for a second admin, H1) and its approval;
  creating, deactivating and reactivating a type; every issuer change; every decision on a seller's
  certificate or a product certification (approve, reject, revoke, suspend, reinstate).
- The reverters (`application/registry/registry-reverters.ts`) restore the revision before as a
  **new** published revision (a save is never an edit), lock the type or policy row first, and
  publish the save's own event (`certification-type-revised.v1`, `claim-policy-changed.v1`). Only
  `claim-policy-changed.v1` triggers a re-evaluation today (catalog re-checks the tags the policy
  touches); nothing consumes `certification-type-revised.v1` yet (see Open below). Audit: `certification.type.reverted`,
  `certification.claim-policy.reverted`, each with `requestId`.
- **Safety**: a revert is classified by the save's own rule (`classifyTypeRevision`,
  `policyRevisionDiff`). One that would relax enforcement is `not-permitted` and the request stays
  open, so a System request can never be used to loosen what `evaluateClaim` allows without the
  second admin of H1. A revert while a relaxation of the subject is pending is `not-permitted` too.
- Checks that open a unit of their own run in the reverters' pre-unit `check` (the optional
  `SystemChangeReverter.check`, called by system-requests before the decision unit): the decider
  (reviewer or withdrawing author) must hold `certification.type.edit` or
  `certification.claim-policy.edit`, and every platform category a restored policy row adds or
  changes must still be active in the Market. Any error is `not-permitted`. Inside the unit the
  revert re-runs the pure checks of the save: `validateTypeRevision` against the Market's locales
  now (claim terms, texts, `verificationMode`), and the relaxation rule.
- The type row gained `lockType` (an update under the version guard that changes nothing), the
  same lock-first pattern as the policy row.
- Open (predates this hook): catalog subscribes to `claim-policy-changed.v1` but not to
  `certification-type-revised.v1`, so a type save (or revert) that changes `defaultBasis` triggers
  no tag re-check of its own. A revert can only make `defaultBasis` stricter.

## Type reactivation: the second admin approves what they saw

Fixed before "add a new type" (FE-091; new-type design section 5):

- `type-approve-reactivation` refuses `conflict.stale` when the type's `publishedRevisionId` is no
  longer the proposal's `basedOnRevisionId`, the same check as `type-approve-relaxation`. The
  approval never makes active a revision the second admin did not see.
- `type-save-revision` refuses `review.proposal-pending` while a `type-reactivation` proposal of
  the type is pending (publish-now and relaxing saves alike). The proposer withdraws it, or a
  second admin decides it, before the type is edited.
- A System requests revert of a type is `not-permitted` while a reactivation of the type is
  pending, as it already was during a pending relaxation.

## Add a new certificate type from the admin panel (FE-091, server side)

An admin with the protected `certification.type.edit` proposes a new type; a second admin with the
same key approves it (H1). Endpoints under `certification/admin/types`:

- `GET new-options`: the Market's locales, the modes, the default bases, the badge artwork keys
  and the field limits the form needs.
- `POST` (201): code, mode, flags, default basis, badge key, texts and claim terms per locale and an
  optional reason. The type is stored `proposed` with revision 1 and a `type-creation` proposal.
  `type.code-reserved` (a code of the Market's seed) and `type.code-taken` (any status, the unique
  `(market, code)` index) answer 409.
- `POST :typeId/revisions` while proposed: the proposer only (`review.not-proposer`) saves a new
  revision; the old proposal is closed `superseded` and a new one opens (outcome
  `proposal-revised`). The reason is sealed under the new proposal.
- `POST :typeId/creations/:proposalId/approve`: a second admin, on the revision they saw (stale
  version or revision answers `conflict.stale`). The type becomes `active` in the same unit and
  `certification-type-activated.v1` is published. Reject (another admin) and withdraw (the
  proposer) close the type `rejected` or `withdrawn`; a closed type is frozen
  (`type.proposal-closed`) and never becomes live.
- `GET` lists hide rejected and withdrawn types unless `closed=true`; `GET :typeId` returns
  `pendingCreation` for a proposed type.

Rules for every type revision, new or edited (`validateTypeRevision`; the seeds of both Market
fixtures pass them): a `THIRD_PARTY_DOCUMENT` type needs a document; a `SELF_DECLARATION` type has
no issuer registry; the badge names a key of `config/certification-badge-artwork/keys.json`
(`text` shows the type's name); names and descriptions carry no forbidden word (guarantee, fatwa,
ruling, cure, allergy, health, "MondaPac certified" and similar; `domain/type-wording-data.ts`,
owned by Hassan), also split, dotted or stretched (`guaran-tee`, `g.u.a.r.a.n.t.e.e`,
`guaaaranteed`: a run of whole words is joined and its repeated letters folded); no claim term is
made only of words on the stop-list of common words (food, fresh, natural, quality, certified and
similar), so `fresh food` is refused and `certified organic` is not. The admin type list reads open
types first and closed ones only on request, so closed proposals never push an open type off its
bound. A seed code held by a type that is not live is a seed fault (`type.seed-code-not-live`).

Database (migration `20261123090000_certification_type_creation`): `status` adds `proposed`,
`rejected` and `withdrawn`; `subject_kind` adds `type-creation`. Two triggers keep the lifecycle:
a type is never inserted closed, a proposed type moves only to active, rejected or withdrawn, a
closed type is frozen and a live type stays active or inactive. Grants are unchanged.

**Exception to Hassan #142 (every type is read).** A proposed, rejected or withdrawn type is not
read by the published-types reader (claim vocabulary and type list), the seller type catalog or
the raw statements S1 to S3. Until a second admin approves it, a new type's claim terms block no
text, so one admin alone cannot block listings with a common word; a closed proposal never had an
effect. The repository's `type()` returns live types only; `typeOfAnyStatus()` serves the admin
registry's read, save and proposal paths only. Needs Hassan's review.

Deviations:

- A type-creation proposal publishes no `relaxation-proposed.v1`: its subject enum is a published
  contract, and the event has no consumer yet. The mail consumer takes a v2 that adds
  `type-creation`.
- Approval publishes only `certification-type-activated.v1`, not also a revision event: the outbox
  holds one event per aggregate version. A future re-scan consumer (FE-145) must also subscribe to
  `certification-type-activated.v1`: for a type that was never live, activation is the only signal
  that its claim terms are new.
- The audit rows (`certification.type.proposed`, `.proposal-revised`, `.created`) carry ids, the
  revision number and whether a reason was given, not the code (there is no free-text audit field
  kind).
- No route-specific rate limit; the other type writes have none either.
- The badge artwork list is configuration, not a domain constant, so artwork names are not literals
  in core code.

## Issuer readiness (certificate structure upgrade, PR 0.4)

An active type that needs a registry issuer and has no `active` one accepts no submission
(`issuer.not-active`). Both panels now say so before anyone fills in a form.

- API: `GET certification/admin/types` (each row) and `GET certification/admin/types/:typeId` carry
  `activeIssuers`: the number of issuers in state `active`, 0 when a certificate of the type cannot
  be sent, null when the published revision needs no registry issuer. Proposed, closed-to-new and
  derecognised issuers do not count. The rule stays the key `certification.type.view`: the answer is
  a number, never an issuer's name. No migration, no new permission, no new route.
- Admin: the types list has the column "Active issuers"; an active type with 0 reads "Active, no
  issuer" (`readinessOf`, derived in the panel; the stored status stays `active`). The count and the
  type page link to `/certificates/issuers?type=<typeId>`, only for an admin who may view issuers.
  That page keeps the type through the state filter and paging, and New issuer opens with it chosen.
- Seller: in "Add a certificate" a type without an issuer (`lacksIssuer`) is not a choice; it is
  listed under "No issuer yet" with "Suggest an issuer". The button keeps the rule that a request
  belongs to a draft: it creates the draft of the type, then opens its form with
  `?suggest-issuer=1`, which opens "My issuer isn't listed" once and leaves the address.
- `form.issuer.empty` no longer promises an email: nothing is sent when a type gets its first
  issuer. Only a seller who sent an issuer request is mailed (FE-20261224-first-issuer-seller-mail).
- Not built here: the "Approved sellers" column of sample 1 (FE-20261224-type-approved-sellers-count);
  Purpose, Who can apply and Requirements arrive with phases 1 and 3.
- Screenshots: `apps/admin/test/cert-type-new-shots`, `apps/seller/test/certificate-start-shots`.

## Panel: New type screens (FE-091 PR 4)

- `apps/admin/src/certificates/type-registry/type-fields.tsx` holds the shared Rules and Wording fieldsets, the artwork Select (fed by `GET certification/admin/types/new-options`) and the focus-taking `ErrorSummary`; the New type form and the change form both use them.
- `impact-count.tsx` reads `POST catalog/admin/claim-terms/impact-count`; a failed count never blocks sending or viewing.
- The proposed type page (`type-creation.tsx`) takes Approve/Reject/Withdraw from the proposal `actions` and the proposer. The "No one else can approve" message is keyed on `actions.approve.code === review.no-other-admin`, which the API does not send yet.
- Screenshots: `apps/admin/test/cert-type-new-shots`.

## Organic in the seed (certificate structure, PR 0.5)

`config/certification-seed/AU.json` holds `organic`: active, third-party document, issuer, document
and expiry date required, artwork `organic`, terms `organic` and `certified organic`. The worker's
seed job creates it at the next start; `scripts/demo-seed/claim-vocabulary.mjs` no longer writes it,
so sample and real installations get the same type. No migration.

**What the words do.** From then on a text with one of the terms is refused at its next save, on
every surface that asks `matchClaimTerms` (product, Offer, category, topic, store, blog, showcase).
An admin's Approve is refused too (`claim-text.refused`): a product, Offer or Offer change that was
already waiting for review with one of the words must go back to its author. What is published stays
published. As for every term, the word is also found split (`o-r-g-a-n-i-c`), inside a longer word
(`organically`, `inorganic`) and across a word break (`Morgan ice cream` holds "organic"): such a
text needs other wording. Arabic and Persian words for organic are not terms
(FE-20261224-organic-terms-ar-fa).

**Before the release that brings it to a database with products**, run the read-only
`scripts/db/reports/claim-word-product-texts.sql`: it shows the type's row, if any, and counts the
products and Offers whose texts use the words.

**If the code is already there** (the report's first answer):

- `active` or `inactive` (every sample database): the job leaves it as it is, with its own texts and
  terms.
- `proposed` (an admin proposed it by hand): the job logs `certification.seed-types.code-not-live`
  and fails with `type.seed-code-not-live` at each run; the other types are still created. Read the
  proposal: a second admin approves it, and the job is quiet from the next run. Rejecting it or
  withdrawing it closes the code for good (next line), so do that only on purpose.
- `rejected` or `withdrawn`: a closed type is frozen by a trigger and its code is never reused, so
  the panel cannot repair it. Organic stays missing and the job keeps failing until a reviewed
  migration deals with the row (Mojtaba, Hassan). A new installation cannot get here: the job
  creates `organic` at the worker's first start and the code is then reserved.

## Starting list of issuers (certificates build PR 0.3, 2026-12-24)

- The worker's type seed job now also writes the Market's starting issuers
  (`SeedCertificationIssuers`, `config/certification-issuer-seed/<MARKET>.json`), always `proposed`.
  AU: 18 halal bodies of the Department of Agriculture, Fisheries and Forestry's list for red meat
  **export**. The names were the same in the page's versions of 5 May, 8 July and 1 October 2026.
- Nothing changes for sellers until an admin activates an issuer with an expert's approval
  reference: only active issuers can be chosen, and `issuer.not-active` still refuses the rest.
- Create only, by a computed id and by the name key. Renaming, closing or derecognising an issuer is
  never undone, and removing a row from the file removes nothing from a database.
- The same list may gain an `organic` entry once that type is in the type seed (PR 0.5); a list whose
  type is not live is skipped, so the order of the two does not matter. NASAA is left out on purpose.
  Kosher has no list.
- `purpose` in the file accepts only `export`, because the note on the issuer's page says so.
- Postponed: showing the list's source and date in the panel
  (FE-20261224-issuer-seed-source-in-panel) and a regular check of the official page
  (FE-20261224-issuer-official-list-check).
