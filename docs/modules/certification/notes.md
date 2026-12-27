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

## One admin creates or reactivates a type (certificates build PR 0.1, 2026-12-24)

Owner decision of 24 December 2026: with one admin in the team nobody could approve a new type. A
Market can now let the proposer approve alone, for a new type and for the reactivation of a type,
and for nothing else.

- **The rule.** `GET` and `PUT certification/admin/type-approval-rule`:
  `{ secondAdminRequired, version, updatedAt, updatedBy }`. On (version 0, no row) until an admin
  changes it. Reading needs `certification.type.view`, changing `certification.type.edit`, the version
  read and a two-step code (`certification.type-approval-rule.change`), in both directions. Audited as
  `certification.type-approval-rule.changed`. A save that changes nothing needs no code. It is not
  the `certification` area of Approval rules, which reviews an edit after it is published.
- **The approval.** Same routes as a second admin's: `POST types/:typeId/creations/:proposalId/approve`
  and `.../reactivations/:proposalId/approve`, body `{ version, reason }`. For the proposer the
  reason is required (400 `reason`/`required`); for a second admin it is refused
  (`reason`/`not-expected`), so nobody believes it was stored.
- **The code.** Action `certification.type.self-approve`, `subjectBound`. The subject is
  `<type id>:<proposal id>:<proposal version>`. The proposal id is there because an edited proposal
  is a new row that starts at version 1 again: with the type and version alone, a code given for the
  first text would open the edited one. The panel does not build it: the type read returns
  `selfApproval: { actionKey, subject }` on the pending proposal when the reader may approve alone,
  otherwise null.
- **Order in the unit** (`approve-type-proposal.ts`): rule, version and base revision, reason, type
  row, proposal row, then the code, whose subject is built from the stored proposal. Any refusal
  rolls the unit back, so a stale version never costs a code.
- **Every other subject** (type relaxation, claim policy, issuer reactivation) still goes through
  `closeProposal`, and product certificates through their own rule: the proposer is refused
  whatever the setting says. The CHECK `relaxation_proposals_single_admin_check` says the same.
- **Audit.** `certification.type.created` and `.reactivation-approved` now name the type (target), the
  proposal id and version, `decisionMode`, whether a reason was given, and the session and time of
  the code (null for a second admin).
- **A race that is accepted.** An approval reads the rule without locking it: if an admin turns the
  rule back on at that moment, an approval already running may be stored just after it.
- **Release.** An API node of the release before ignores the rule and keeps refusing the proposer.
- Postponed: showing the decision and its reason on the type page
  (`FE-20261224-type-decision-history`); telling the other admins when the rule is changed
  (`FE-20261224-type-rule-change-notice`).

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
- Seller: a type without an issuer (`lacksIssuer`) offers no start: its requirements page (below) says
  "No issuer yet" and has "Suggest an issuer". The button keeps the rule that a request belongs to a
  draft: it creates the draft of the type, then opens its form with `?suggest-issuer=1`, which opens
  "My issuer isn't listed" once and leaves the address.
- `form.issuer.empty` no longer promises an email: nothing is sent when a type gets its first
  issuer. Only a seller who sent an issuer request is mailed (FE-20261224-first-issuer-seller-mail).
- Not built here: the "Approved sellers" column of sample 1 (FE-20261224-type-approved-sellers-count);
  Purpose, Who can apply and Requirements arrive with phases 1 and 3.
- Screenshots: `apps/admin/test/cert-type-new-shots`, `apps/seller/test/certificate-start-shots`.

## Panel: one admin activates a type (certificates build PR 0.2, 2026-12-24)

- **The switch** "New certificate types need a second admin" is a section of its own on Settings,
  Approval rules (`system-requests/type-rule-section.tsx` in `review-policy.tsx`; palette id
  `type-approval-rule`). It shows with `certification.type.view` and changes with
  `certification.type.edit`, so an admin without `system-requests.policy.manage` can still save it. It
  is a draft in the page's Save bar like the rest, but takes no note: it opens no review request.
- **Activation.** When the pending creation or reactivation carries `selfApproval`, the type page offers
  "Activate type" and `self-approve-dialog.tsx` asks for the reason. The count of products and Offers
  that use the words shows for a new type only; the words of an inactive type are checked already.
  The dialogs that approve or activate a type also warn, without blocking, when it needs an issuer
  and none is active.
- **The code** comes from the shared dialog. `useGuardedCall` and `useStepUpProof` take an optional
  `ProofSubject`; the subject goes with the code only when the refused request asks for that same
  `actionKey`. Every other caller sends what it sent before. Closing the code dialog keeps the reason.
- **One admin only (FE-161).** `type-editors.ts` counts the active admins who hold
  `certification.type.edit`, from the team list and the role catalogue. One: the proposer reads why
  nobody can approve, with a link to the switch. Two or more while the switch is off: the settings page
  reminds to turn it on. Without permission to read the team or the roles nothing is claimed.
- Not built: the "See them" link of mock 11 (`FE-20261224-type-activation-product-links`).
- Screenshots: `apps/admin/test/type-activation-shots`.

## Panel: New type screens (FE-091 PR 4)

- `apps/admin/src/certificates/type-registry/type-fields.tsx` holds the shared Rules and Wording fieldsets, the artwork Select (fed by `GET certification/admin/types/new-options`) and the focus-taking `ErrorSummary`; the New type form and the change form both use them.
- `impact-count.tsx` reads `POST catalog/admin/claim-terms/impact-count`; a failed count never blocks sending or viewing.
- The proposed type page (`type-creation.tsx`) takes Approve/Reject/Withdraw from the proposal `actions` and the proposer. The "No one else can approve" message comes from the panel's own count since PR 0.2 (below).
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

## Seller guide and requirements of a type (certificate structure PR 1.1a)

Part of the type revision, in the same save, review and history. No new route:

- `GET certification/admin/types/:typeId`: `content.locales.<locale>.sellerGuide` and
  `content.requirements`, for the published and the pending revision. A requirement is
  `{ key, kind, required, locales: { <locale>: { title, help } }, choices: [{ key, labels }] }`; the
  order of both lists is the order shown.
- `POST certification/admin/types` and `POST certification/admin/types/:typeId/revisions` take the
  same content. In a save, an **omitted** `requirements` or `sellerGuide` keeps the published one, so
  a client that does not know them never erases them; `[]`, `null` or a blank text clears it.
- `GET certification/admin/types/new-options`: `requirementKinds` and the limits.
- The seller's certificate form options: each active type has `revisionId`, `guides` (per locale)
  and `requirements`.

Rules (`domain/type-requirement.ts`):

- A title is needed in every language the type's name is needed in; a Draft language is optional.
  A choice is labelled in exactly the languages of its requirement, and no two labels read the same.
- Every text is plain text without a forbidden word (`domain/type-text.ts`, shared with the name and
  description). The guide and the help may have line breaks; nothing else may.
- Refusals are `type.revision-invalid` with `issues`: `type.requirement-*` carries `requirement` (the
  position in the list sent, from 0) and, for a text, `locale`; `type.guide-invalid` carries `locale`.
- Relaxations: `requirement-removed` (a renamed key is a removal), `requirement-no-longer-required`,
  `requirement-kind-changed`. New words, a new order and the list of choices are not relaxations; they
  still show in the difference: `guides.<locale>`, `requirements.<key>`, `.required`,
  `.title.<locale>`, `.help.<locale>`, `.choices.<choice>.<locale>`, `.choice-order` and
  `requirement-order`. An added or removed requirement lists all its lines.
- A revert in System requests that would remove or ease a requirement is `not-permitted`, as for
  every relaxation, so a revert never adds a text or file requirement either.
- Audit: `textRequirementsAdded` and `fileRequirementsAdded` on every save, proposal and relaxation
  approval. Counts, not keys: there is no free-text audit field kind. The entry names the revision,
  which holds the requirements.
- Seeds have no requirements. An admin adds them.

Rollout: do not add a requirement until **every** API node runs the version with this change. A save
through an older node writes a revision without guides and requirements and does not wait for a
second admin, because that node does not know them. A roll back of the API has the same effect: add
no requirement before the release is settled.

Difference order: the kind and required line of every requirement comes right after the settings,
before all wording, because a review request keeps only the first 100 changed paths.

The admin panel shows every line of the difference in words: see "Conditions in the admin panel".

## Limits of a type (certificate structure PR 1.1b)

Part of the type revision, in the same save, review and history. No new route. Five optional fields
of `content`, on the same routes as the requirements above:

| Field | Values | Cleared by |
|---|---|---|
| `eligibleActivityIds` | Up to 100 ids of catalog's business activities; empty is every seller | `[]` |
| `maxValidityMonths` | 1 to 120 | `null` |
| `minDaysLeft` | 1 to 365 | `null` |
| `reminderDays` | Up to 6 different days, 1 to 366; answered largest first; empty is the days of the Market | `[]` |
| `reviewChecks` | Up to 6 of `{ key, text }` in the order shown; `text` 1 to 200 characters, one language | `[]` |

- A field left out of a save keeps the published value. When the save turns `requiresExpiry` off,
  the validity, days left and reminders that were left out are cleared: they need an expiry date.
- `GET certification/admin/types/new-options` gives the limits of the fields.
- Refusals are `type.revision-invalid` with `issues`: `type.eligible-activities-invalid`,
  `type.eligible-activity-unknown` (`activity`: position in the list sent, from 0),
  `type.max-validity-invalid`, `type.min-days-left-invalid`, `type.min-days-left-exceeds-validity`,
  `type.reminder-days-invalid`, `type.limits-need-expiry`, `type.review-checks-too-many`,
  `type.review-check-key-invalid`, `-key-duplicate` and `-text-invalid` (`check`: position).
- Only an activity the save adds must be active in catalog. One already listed stays when catalog
  retires it, so it never blocks a later save. `access.unavailable` when catalog does not answer.
- Relaxations: `eligible-activities-widened`, `max-validity-eased`, `min-days-left-eased`,
  `review-check-removed` (a renamed key is a removal). Reminder days, and new words or a new order
  of the checks, are not relaxations.
- Paths in the difference: `eligibleActivities` (`all` or `listed`), `eligibleActivities.<id>`,
  `maxValidityMonths`, `minDaysLeft`, `reminderDays` (numbers as text), `reviewChecks.<key>` and
  `review-check-order`. The activity ids come last, so they never push another limit out of the
  100 paths a review request names.

The seller's side:

- `own-certificate.submit` answers 422 with `certificate.validity-too-long` (`details.max`, months),
  `certificate.too-few-days-left` (`details.min`, days) or `certificate.activity-not-eligible`. The
  validity counts from the issue date, which is then required; a self-declaration has none and counts
  from today. The same day of the last month still passes. When the store and its address are on
  different days, the stricter day counts.
- The limits are checked when the seller submits, not again when a reviewer approves.
- The activity is checked for a record that was never approved. Starting a draft is not refused.
- The form options give each type its limits, the reminder days in force, and `eligibility`
  (`eligible`, `not-eligible`, `unknown` when the activities could not be read).
- The warning job, the "expires soon" status and the banner use the reminder days of the approved
  submission's own type revision, else the Market's. The day to renew by stays the Market's.
- Review checks are in the admin answers only. How a reviewer records them is in "Answers and extra
  checks on the review page".

- Set no limit until every API and worker node runs this version, and clear the limits before a
  rollback: an older API node saves a type without them and does not ask for a second admin.

Not changed, on the future list: manufacturer certificates keep the reminder days of the Market
(FE-20261224-manufacturer-certificate-reminder-days), and retiring or merging a business activity
does not tell the admin which types list it (FE-20261224-retired-activity-certificate-types).

## Conditions in the admin panel (certificate structure PR 1.2)

The New type page, the change page and the page of a type edit and show the guide, the requirements
and the limits of the two sections above. Code: `apps/admin/src/certificates/type-registry`.

- Order of the form: rules, who can apply, what the seller must provide, validity, extra review
  checks, wording. "Needs an expiry date" is in Validity, since the limits there need it.
- `conditions.ts` holds the draft, what it sends, its problems and its changes. The panel always
  sends every condition, so a save never depends on "omitted keeps the published value".
- `conditionChanges` repeats the API's relaxation rules (`classifyRequirements`, `classifyLimits`),
  only to say before the save which changes need a second admin. The API decides; a new rule there
  must be added here too. A save with one such change waits as a whole.
- The key of a requirement, a choice or a check never follows its text, and a key of the published
  revision is not given to a new requirement: a changed key is a removal for the API.
- `diff-words.ts` puts the paths of the difference in words. A new path shows as it is until added.
- `Preview as seller` shows the draft on the screen. The seller's own page is PR 1.4 and must read
  the same. The review checks are never in it.
- A refused save shows at the end of the confirm dialog and is scrolled to (`SaveProblem`): the
  list of changes above it can be longer than the screen.
- Activity names need `catalog.business-activity.read`. Without it, or when catalog does not answer,
  the saved activities stay and cannot be changed.
- A save of a type can be up to 60 KB through the panel's relay (it was 16 KB, too little for the
  requirements in several languages).
- Not shown, because `new-options` does not give them: the Market's own reminder days and its
  standard review checks (`FE-20261224-certificate-type-market-defaults`).

## Available to you and the requirements page (certificate structure PR 1.4)

Seller panel only: no API change, route, permission or migration. Everything comes from
`GET certification/seller/certificate-options`; an API without the conditions reads as a type
without any.

- **Settings › Certificates** has two sections. "Your certificates" is the list as before.
  "Available to you" (`available-certificates.tsx`) lists the active types without an open
  certificate, except those whose `eligibility` is `not-eligible`; types without an issuer come last
  with "No issuer yet". The search shows from 8 types (`SEARCH_THRESHOLD` of `packages/ui`).
- **"Add a certificate"** moves the focus to that section, and so does `?add=1`. The start dialog of
  before is gone: its choice is the list, and its start is on the requirements page.
- **`/settings/certificates/requirements/<type code>`** (`certificate-requirements.tsx`) reads like
  the admin's "Preview as seller": guide, who can apply, what you need, accepted issuers.
  `fixedRowsOf` is a copy of the admin's `fixedRows`; change both. The review checks are never sent
  to a seller. "Start application" creates the draft and opens its form; only then is anything
  written. A code that is not an active type shows "We couldn't find this".
- **No start** when the seller has an open certificate of the type (the page links to it), when the
  type is for other activities (with "Ask to change your business activity" for a member who may), or
  without an issuer. `unknown` eligibility lets the seller start and says the submit checks it.
- **Names of activities** (`readCertificateActivities`) are read only when a type is limited: the
  names need `catalog.own-product.edit`, the seller's own set `sellers.business-identity.edit` (or,
  before approval, the seller's file). Without them, or after 2 seconds, the page uses general words;
  who can apply is always the API's answer.
- **Submit refusals** of the limits have their own words with the number of the type
  (`certification.error.limit-of-type.*`).
- **Offer page:** the Badges card links each badge whose certificate the seller does not have to that
  type's requirements; self-declared types have their own line, since no certificate is needed.
- **Dates:** the list and the page name the issue date only when the type has a longest validity; the
  form still shows the field for every type, and there the API doesn't need it.
- **A refused start** moves the focus to its message at the top. So does the Review page's
  submit since PR 1.5 (FE-20261225-certificate-review-refusal-focus).
- Texts of the Market keep their language (`marketText` gives the locale for `lang`).
- Not built: Covers (phase 4), business licences and the badge or licence filter (phase 3), "My
  certificate isn't listed" (PR 2.1). The requirements inside the form came with PR 1.5 (below). Later:
  FE-20261224-claim-word-refusal-requirements-link.
- Screenshots: `apps/seller/test/certificate-start-shots`.

## Starting list of issuers (certificates build PR 0.3, 2026-12-24)

- The worker's type seed job now also writes the Market's starting issuers
  (`SeedCertificationIssuers`, `config/certification-issuer-seed/<MARKET>.json`), always `proposed`.
  AU: 18 halal bodies of the Department of Agriculture, Fisheries and Forestry's list for red meat
  **export**. The names were the same in the page's versions of 5 May, 8 July and 1 October 2026.
- Nothing changes for sellers until an admin activates an issuer with an expert's approval
  reference: only active issuers can be chosen, and `issuer.not-active` still refuses the rest.
- Create only, by a computed id and by the name key. Renaming, closing or derecognising an issuer is
  never undone, and removing a row from the file removes nothing from a database.
- Organic (same day, after PR 0.5): the 4 approved certifying bodies on the department's **export**
  page, last updated 13 March 2026; the versions of 8 July and 23 December 2025 name the same four.
  The page gives no address, so these rows have no `locality`. NASAA Certified Organic is left out on
  purpose: it stopped certifying for the standard on 26 June 2025 (notice 2025-03).
- Both pages, halal and organic, were read on 2026-12-24 (`readOn`) from a stored copy, not from the
  live site. Look at the live page before activating any issuer.
- A list whose type is not live is skipped. Kosher has no list.
- `purpose` in the file accepts only `export`, because the note on the issuer's page says so.
- Postponed: showing the list's source and date in the panel
  (FE-20261224-issuer-seed-source-in-panel) and a regular check of the official page
  (FE-20261224-issuer-official-list-check).

## Answers to the requirements of a type (certificate structure PR 1.3)

No new route; the routes under the seller's `certificates` and the review page carry more.

- `PUT certificates/:id` takes `typeRevisionId` and `answers`, both or neither. `answers` is a map
  from the requirement's key to `true` (confirmation), a text, a date `YYYY-MM-DD` or a choice key;
  `null` or a missing key is "not answered". It replaces all answers. Without the pair the stored
  answers stay, so a client that does not know them never erases them.
- `typeRevisionId` is the revision whose requirements the form showed. Any revision that was ever
  published is accepted, so typing is not lost when an admin publishes in between; a revision that
  waits for a second admin is not.
- `POST certificates/:id/documents` takes an optional `requirementKey`: the file then answers that
  requirement of the published revision instead of being the certificate. At most 3 files per
  requirement (`document.requirement-limit-reached`), 10 per certificate in all, today's quota.
- `GET certificates/:id` has `requirements`: the published revision's `items`, `answers` (those that
  still fit), `seenRevisionId`, `publishedRevisionId`, `changed` and `changes` (`added`, `changed`,
  `removed` per key). Each document has `requirementKey`.
- `POST certificates/:id/submit`: 409 `certificate.requirements-changed` when the revision seen is
  not the published one, checked again inside the write; 422 `certificate.incomplete` with
  `answers.<key>` and `required`, or `not-asked` for a file whose requirement is gone (the seller
  removes it). A draft that never saw a revision is sent only while the type asks nothing.
- Review page: `submission.requirements`, what the submission's own revision asked, each with
  `answered` and `answer`. An answered text that cannot be opened (the seller's key is gone) is
  `answered: true, answer: null`. The page's existing audit entry covers the reading.
- An approval that needs a document counts files of the certificate only, not files that answer a
  requirement.
- While a submission waits, a save with the same answers writes nothing; a changed answer withdraws
  it, like any other edit. A save that sends no answers never counts as a changed answer.
- `content_schema_version` is 2; submissions of version 1 are still read and verified.

Release: publish no type with requirements until every API node runs this version. An older node
submits without checking the requirements and without the answers.

Limits, on purpose:

- With no malware scanner configured, a file that answers a requirement is accepted unscanned, as
  the certificate file is today. It takes the same upload path, so a scanner covers both.
- A reviewer's opening of a file is recorded. A seller opening their own file is not, as today.
- A date is stored in clear and stays after the seller's key is destroyed, so an admin should not
  ask for a personal date such as a date of birth. The admin form (PR 1.2) says so in its help.
- A type can ask for more required files than the 10 per certificate allow, because the certificate
  takes one itself. Nothing stops an admin yet: FE item `certificate-required-files-over-limit`.

## Answers and extra checks on the review page (certificate structure PR 1.6, 2026-12-24)

The server:

- The review page shows the form for an issuer's confirmation only when the issuer has a registered
  contact in use, and otherwise says that it has none ("Registered contacts of an issuer" below).
- The checks of a review are the Market's (`reviewChecks` in the Market config) and then the extra
  checks of the type. The extra checks come from the submission's own revision: one that an admin
  publishes later does not change a review that is waiting.
- An extra check is recorded as `type-check-<key>` in `submission_review_checks.check_code`. The
  Market's policy may not use a code that starts with `type-check-`; the API refuses to start with
  one. So the two kinds never share a code, and no migration was needed.
- Every extra check is required. As with the Market's, the latest record must be `done` or
  `not-applicable`. A missing check or a `problem` refuses the approval with 422
  `review.checks-incomplete` and the check's code as the path, inside the decision's own unit.
  Request changes and Decline never wait for a check.
- `checks[]` of the review page has `text`: the words the admin wrote for an extra check, `null` for
  a check of the Market, whose words come from the panel's catalogue. No seller answer has it.

The admin panel (`apps/admin/src/certificates/review`):

- "Seller's answers" shows each question of the submission's revision with its answer, and is hidden
  when nothing was asked. Files that answer a question stand under it, the certificate's own files
  under Documents. Opening one takes the recorded download route, as before.
- Checks are in two groups, with the number settled, only when the type has extra checks.
- Approve follows the checks, scope and confirmation as they are saved. The page is not read again
  for that, because each reading decrypts the seller's data and writes an audit entry. The server
  decides either way.
- Two faults of the page were repaired on the way: the download buttons never showed, because the
  page dropped the document's id, and files were numbered from 2.

Release: set no extra checks until every API node runs this version. An older node approves without
asking for them. Files can be opened only with `CERTIFICATION_REVIEWER_DOCUMENTS_ENABLED=true`; while
it is off the download button is shown, answers that downloads are off, and the reviewer cannot see
the files of the answers.

Tried on the real API, 2026-12-25 (local PostgreSQL, API, worker and the built admin panel in a
browser, the loader's `ci` data): a new revision of `halal` with six questions and two extra checks,
a seller's answers and file, then the review page. The answers showed, both files downloaded and
each download was in the audit log. Approve was refused by the server with nothing recorded, with
the Market's checks only, and with an extra check marked Problem; it went through once both were
settled, without a reload. The malware scanner was a stand-in that answers clean.

Not changed, on the future list: manufacturer certificates still ask for the Market's checks only
(FE-20261224-manufacturer-certificate-type-checks), and after a save the location and scope card still
says "Not recorded yet" until the page is opened again (FE-20261225-certificate-scope-text-after-save).

## The form with the type's requirements (certificate structure PR 1.5)

Seller panel only: no API change, route, permission or migration. It uses the API of PR 1.3.

- **The form** (`certificate-form.tsx`) has a "Requirements" card between "Certificate details" and
  "Certificate file" when the type asks for something. `requirement-fields.tsx` draws one field per
  requirement by its kind; a choice is radio buttons up to 5 choices and a select from 6. Files sit
  under their own requirement, with the limit per requirement and the shared limit of the
  certificate. The rules without UI are in `requirements.ts`.
- **Saving** sends `answers` with the published `typeRevisionId`. "Draft saved at {time}" shows after
  a save and when a saved draft is opened. A file goes to the server when it is chosen.
- **Review** saves first when something changed, then lists every missing item in the summary at the
  top, each with a link to its field, and stays on the form. It opens the review page only when
  nothing is missing. The server still decides at the submit.
- **The requirements changed** (`requirements.changed`): a banner lists the new and changed items,
  which carry a "New" or "Changed" badge, and how many are gone. A save records that the seller saw
  them. Files of a requirement that is gone are in "Files no longer needed" and must be removed. The
  review page blocks the submit until then and sends the seller back to the form.
- **Changed during a review:** a submission under review keeps its own requirements, so the form says
  nothing. When an edit or a file withdraws it, the banner appears and takes the focus; only the
  next save counts as seen in the panel. The API counts the withdrawing save already, so after a
  reload the banner is gone
  (FE-20261225-certificate-withdrawing-save-not-seen).
- **A renewal** opens with the earlier answers that still fit; the banner names what is new.
- The review page and the status page list the answers with the other details.
- Not built, on purpose: the banner has no date (FE-20261224-certificate-requirements-changed-date);
  the status page of a waiting submission reads the titles of the published revision
  (FE-20261224-certificate-status-own-revision); a stored file has no name, only "File n".
- Tried in a browser on the real API on 25 Dec 2026: start, answers, files, submit, requirements that
  change during a draft and during a review (withdrawn by a save and by a file), and a renewal. Not
  tried there: a view-only member and a self-declared type. Screenshots use fixtures.
- Screenshots: `apps/seller/test/certificate-start-shots`, the `apply*`, `review-*` and
  `status-answers` views.

## Registered contacts of an issuer (2026-12-25)

A reviewer confirms a certificate with its issuer only through one of the issuer's registered
contacts (design 3.2 rule 7). The issuer page has a card for them (CA5), and the API two routes:

- `POST certification/admin/issuers/:id/contacts` with `version`, `kind` (`email-domain`, `phone`,
  `web-page`) and `value`; `POST .../contacts/:contactId/retire` with `version`. Both need
  `certification.issuer.edit` (protected) and are refused in an acting-as session. `GET
  issuers/:id` returns `contacts`, those in use.
- Each change moves the issuer's version, so two admins cannot add the same contact or pass the
  limit of 20 together. No event: no other module uses a contact.
- Values are stored normalised (`domain/issuer-contact.ts`): a lower-case ASCII domain, digits with
  an optional `+`, or an `https` address without a sign-in name, port or fragment. A look-alike
  letter is refused in a domain and shows as `xn--` in an address. Shared mail services (gmail.com, yahoo.com.au,
  bigpond.com and others) and bare country endings (com.au) are refused as an email domain, because
  anyone can open a mailbox there. No list is complete, so the form states the rule beside the field.
- A contact is never changed or deleted: recorded confirmations name its row. Removing it sets
  `retired_at`; adding the same one again makes a new row.
- A `derecognised` issuer takes no new contact; its contacts can still be removed.
- Audit: `certification.issuer.contact-added` and `.contact-retired`, with the contact's id and
  kind. The value is on the row, never in the audit trail or a log.

Known limits: the panel does not show a removed contact or which confirmations used it
(FE-20261225-issuer-contact-trace), a removal can pass a confirmation in the same moment
(FE-20261225-issuer-contact-confirm-lock), and nobody records where a contact came from
(FE-20261225-issuer-contact-source).

No migration: the table and its rules exist since slice 2. Release the API before the panel; an
older API leaves the card out.

## Certificates of the dashboard's Next 7 days (dashboard plan PR 3, 2026-12-25)

`certification.list-certificates-ending` counts the approved seller certificates that end in a window, one item per
Market day (a certificate ends in its seller's zone, so one day can hold several instants). Counts only. See
docs/modules/dashboard/notes.md, "Money to sellers and Next 7 days".

## The certificates of a purged application (seller sign-up, 2026-12-26)

- **What.** A waiting seller can prepare certificates and ask for issuers. When `sellers` purges its application,
  `certification.purge-seller-certificates` deletes the certificates with every submission and review row, the
  requests, and the files of both. Design: data design 10.4. An open request leaves the admin queue with it.
- **It keeps an applicant.** Work on a certificate or a request, and an admin's answer to it, counts as work on the
  application. A certificate that waits, was sent back or was declined does not keep the seller for ever.
- **Never** for a seller with a certificate that was ever approved: the use case answers `beyond-draft` and logs an
  error for a person, and the database refuses as well.
- **For new tables.** A table that names a seller, a certificate or a submission joins `PrismaSellerDraftCertificates.purge`, or
  10.4 says why it stays.
- **On** in a Market with `sellers.applicationRetention.purge` (AU since 2026-12-27). Migration `20261225189600` first, then every API and
  worker node, before a Market is switched on.
