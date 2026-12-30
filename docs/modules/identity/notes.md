# identity: build notes (speed mode)

Short notes on identity behaviour added under speed mode (no new G1/G2 documents). The approved
design stays in `brief.md` and `docs/design/`; this file records what changed since.

## Admin step-up (issue #491, 2026-10-25)

A platform admin gives a fresh second-factor proof before a registered sensitive admin action.
It follows the seller step-up (seller OTP policy, 2026-10-16) and reuses its parts.

- **Catalogue.** A step-up action declares `audience: 'admin'` (`StepUpActionDeclaration` in
  `platform/authz/step-up-registry.ts`; omitted means a seller action). Boot refuses an admin
  action that is not `locked` (and so required): there is no per-shop or per-admin rule, the
  platform floor is always "required". Admin actions are never listed on, set through, or proven
  on the seller step-up routes (`step-up.action-unknown` there). First admin action:
  `wallet.settings.change` (wallet `setStatus`); then `customers.account-deletion-settings.change`
  (customers `setAccountDeletionSettings`, package 5a); wallet package 2a adds `wallet.credit.issue`
  and `wallet.credit.approve` (admin credit issuance and its maker-checker decision). Every key is also in `STEP_UP_ACTION_KEYS`
  (`domain/step-up.ts`), the closed list of the audit rows and the allow-list of the verify route
  and the seller policy screen. A registered key missing from it can never be opened (the verify
  route answers `step-up.action-unknown`; BUG-049, 2026-11-29, where 24 admin actions were
  missing); `test/contracts/step-up-action-keys.contract.spec.ts` compares it with the registry
  of the booted app in both roles, and `test/admin-step-up.e2e.spec.ts` verifies a code for every
  registered admin action.
- **Rule.** `RequireStepUp` (the guard's `StepUpCheck` and `IdentityFacade.requireStepUp`): for
  an admin action, an admin session needs a proof of this session for this action from the last
  `STEP_UP_PROOF_MINUTES` (5), made with the account's current active factor
  (`proofCovers` in `domain/step-up.ts`); without one `second-factor.required` with the action
  key, without an active factor `second-factor.enrolment-required`. Any other caller of an admin
  action, and an acting-as session for any action, is `access.denied`; an unregistered key stays
  `access.unavailable`. Seller actions behave as before.
- **Verify.** `POST identity/admin/step-up/verify {actionKey, code}` (`VerifyAdminStepUp`): admin
  session cookie, CSRF token and admin panel origin, rate limit `anonymous-identity`, JSON only
  with a closed body. The code (app or recovery code) is checked and spent by the same
  `SignedInFactorStep` as every signed-in admin code, so it counts on the account's
  `second-factor.account` counter, the one admin sign-in uses: wrong step-up codes lock the factor
  for sign-in too (`second-factor.locked`, 429). On success the proof row is written in the same
  unit and `identity.admin-step-up.verified` is audited (target: the account; after: session id
  and action key; never the code). A wrong code is audited `identity.admin-step-up.refused`
  (`cause` `invalid`, or `locked` for the code that reached the limit) in the unit that counts it;
  the lock-out bounds these rows. A refused guarded request (`second-factor.required`) writes no
  audit row: it is a read-only check with no bound but the HTTP rate limit, and the catalogue's
  one refusal pattern (`pricing.offer-write.refused`) needs a per-actor throttle table to stay
  bounded; the log line records it.
- **Single use.** An admin proof serves one change (Hassan L1, L2): the guarded use case spends
  it through the platform port `STEP_UP_CONSUMER` (`StepUpProofConsumer`, implemented by
  `AdminStepUpConsumer`) inside its own read-write unit, right before the change. The consumer
  opens no unit and passes no gate (like `AuditWriter`), checks the actor, the action, the active
  factor and the proof again, deletes the proof row and answers when it was verified; a
  refusal makes the caller's unit commit nothing. Two units with one proof are serialised on its
  row and exactly one gets it. Seller proofs keep their five-minute window.
- **Storage.** The existing `identity.step_up_proofs` table (keyed by Market, session and action;
  rows go with their session) holds admin proofs as well: no migration (a subject came later, below).
- **Guard.** `@RequiresStepUp('<key>')` covers admin routes unchanged; the guard asks
  `RequireStepUp` (read-only), which picks the rule by the action's audience. The guarded use
  case spends the proof itself before its change (ADR-0018), as wallet `setStatus` does.
- **Acting-as.** Refused by RequireStepUp, VerifyAdminStepUp, the consumer and wallet
  `setStatus`. Over HTTP today an actor carrying the marker is not one identity minted, so the
  actor guard answers `401 session.invalid` before any of them (tested).

### A proof for one subject (certificates PR 0.0, 2026-12-24)

A proof covers an action for five minutes. Where the code must open one record at one version only
(review condition R17 of the certificate structure: an admin activating a certificate type alone),
the action declares `subjectBound: true`. The first is `certification.type.self-approve` (certificates
PR 0.1). Every other action behaves as before.

- **Subject.** An opaque string the caller chooses, `<record id>:<version>` by convention:
  lower-case letters, digits and `. _ : -`, at most 128 characters (`STEP_UP_SUBJECT`, and the same
  CHECK in the database). It is compared exactly and never parsed. Admin actions only; boot refuses
  it on a seller action.
- **Presenting the code.** `POST identity/admin/step-up/verify {actionKey, code, subject}`. The
  subject is required for a bound action and refused for any other (`validation.failed`, path
  `subject`), in both cases before the code is spent. The refusal `second-factor.required` names the
  action only: the panel knows which record it is on and sends the subject itself.
- **Spending it.** `StepUpProofConsumer.consume(context, actionKey, subject)`. Build the subject from
  the record the unit has read, not from the request. Another subject or a changed version answers
  `second-factor.required`. A bound action without a subject, a subject on any other action, or a
  malformed one is a coding error: `access.unavailable`, nothing taken.
- **Not behind the route guard.** `@RequiresStepUp` and `IdentityFacade.requireStepUp` know no
  subject, so they answer `access.unavailable` for a bound action. List it under
  `ENFORCED_INSIDE_THE_FLOW` in the enforcement contract test.
- **Storage.** `identity.step_up_proofs.subject`, null for an action that binds none (migration
  `20261225130050_identity_step_up_subject`). The key stays Market, session and action, so a session
  holds one proof per action and a code for a second subject replaces the first. `down.sql` deletes
  the proofs that have a subject: without the column they would open the whole action.
- **Audit.** `identity.admin-step-up.verified` still names the session and the action, not the
  subject, because an audit field is never free text from a request. The change's own entry names the
  record and version, with the session and time of the proof it spent.
- **Later:** binding today's one-record actions the same way, `FE-20261224-step-up-subject-existing-actions`.

## Admin team step-up (ops test, 2026-11-29)

The ops test on the owner's laptop found that inviting an admin and changing an admin's role asked
for no fresh two-step code, while the seller team routes do and the owner chose in-place TOTP
step-up for sensitive admin changes. It was an omission, not a policy: no decision exempted the
admin team. Five admin actions (`audience: 'admin'`, locked) now cover the admin team and role
routes, each guarded by `@RequiresStepUp` and spent once by its use case in the unit of its change
(`spendAdminStepUp` over `STEP_UP_CONSUMER_SOURCE`, after every rule of the change, right before
the write):

| Action key                                | Route                                                                                    | Use case                         |
| ----------------------------------------- | ---------------------------------------------------------------------------------------- | -------------------------------- |
| `identity.admin-team.invite`              | `POST identity/admin/invitations` (also a sensitive role's proposal)                     | `InviteAdmin`                    |
| `identity.admin-team.change-role`         | `POST identity/admin/accounts/:id/role`                                                  | `AssignAdminRole`                |
| `identity.admin-team.enable`              | `POST identity/admin/accounts/:id/enable`                                                | `EnableAdminAccount`             |
| `identity.admin-team.reset-second-factor` | `POST identity/admin/accounts/:id/second-factor/reset`                                   | `ResetOtherAdminSecondFactor`    |
| `identity.platform-roles.change`          | `POST`, `PUT` and `DELETE identity/admin/roles[/:id]` (also a delete filed for approval) | `Create/Edit/DeletePlatformRole` |

- **No code on purpose:** disabling an admin (a stop, like a wallet freeze: it must stay fast), the
  re-send of an invitation already issued, and revoking one (both narrow nothing open). The seller
  role editor is not affected (its routes keep the seller step-up).
- **System requests:** a reviewer's approve, reject or revert of a people request spends
  system-requests' own decision proof (`system-requests.request.decide-high`); the appliers and
  reverters do not ask for these keys again.
- **Answers:** `403 second-factor.required` or `second-factor.enrolment-required` with
  `details.actionKey`, from the guard or the use case alike; the panel's shared step-up dialog
  asks in place (`useGuardedCall` in the change-role and invite dialogs and the role editor; the
  row actions already used it) and names the action from `step-up.action.identity.*`.
- **A no-op spends nothing:** `role.unchanged` (the same role, or the same name and keys) answers
  before the spend, so the proof stays for the next real change within its five minutes; one code
  still allows at most one change (Hassan, PR #1506, info 2).
- **Fail closed:** the shared role-editor core and `changeAccountStatus` refuse a platform role
  change or an admin's enabling called without the spend (`access.unavailable`, `access.denied`),
  so a new caller cannot skip it (Ali, PR #1506, finding 1).
- **Deferred:** the admin actions on a buyer's account (disable, enable, password-reset link, end
  sessions, rename), and on the seller side starting a Seller Owner's second-factor reset and
  inviting a Seller Owner (`admin-sellers.controller.ts`), still ask for no code; Hassan rated them
  low (the reset takes effect only through the owner's mailed link) and asked to record them
  (future enhancement `FE-20261129-admin-customer-actions-step-up`).

## `customerAccountOf` (wallet review S1, 2026-10-26)

`IdentityFacade.customerAccountOf(context, accountId)` (use case `identity.customer-account-of`):
whether an id names an active customer account of `context.market`, for an admin flow that writes
to a customer's records (the wallet's admin credit). It answers `{accountId}` or `null`, ids only,
never a name or an address. An unknown or malformed id, a seller or admin account, another
Market's account and a disabled account are `null`, alike. Rule `own-resources`, denied while the
seller is not approved; the use case answers only a platform admin that is not acting as a seller
(otherwise `access.denied`); the calling use case has passed its own permission gate. One
read-only unit reading the status only (`AccountRepository.customerStatus`: no credential, so a
customer without a password is answered, and no address); a failed read is `access.unavailable`, so the caller fails closed. Not exposed
over HTTP.

`IdentityFacade.customerAccountErased(context, accountId)` (use case `identity.customer-account-erased`) answers
the same callers whether the account is gone. `customerAccountOf` cannot tell an erased account from a
disabled one, and a disabled one can be enabled again. Used by `promotions` after it gave a coupon.

## Invitation acceptance lock (2026-11-07)

The closing unit of `AcceptSellerInvitation` (Seller Owner and Staff) first takes the invitation's
advisory lock `identity.lock-invitation` (lock class 1706, one lock per Market, tenant and
invitation), then runs at SERIALIZABLE as before (C11). Two acceptances of one invitation used to
read it pending side by side and sometimes ran out of retry attempts with 40001 under the parallel
database run (PR #769); now the second waits for the first's commit and refuses
(`invitation.rejected`). Its snapshot may still predate that commit (the lock is taken inside the
snapshot), so it can still read the invitation pending; its insert of the address then ends that
attempt (40001 under SERIALIZABLE) and the retry reads the invitation accepted: at most two
attempts, never a second account. Two different invitations of one seller stay covered by
SERIALIZABLE (HF5 (a)), not by this lock.

## People changes in Admin Inbox › System requests (2026-11-15)

Area `people` (on by default, high risk). Revertible changes only; creating, deleting, inviting
and revoking were out (owner decision of 15 Nov 2026; creating, inviting and the role delete are
hooked since 18 Nov, see the next section).

- **Hooked writes.** `EditPlatformRole` (kind `identity.platform-role`, subject = role id, values
  `{name, permissionKeys}`), `AssignAdminRole` (`identity.admin-roles`, subject = admin account id,
  values `{roleIds}`, one id in Phase 2) and `EnableAdminAccount` (`identity.admin-status`, values
  `{status}`) open their review in their own serializable unit after the write, always at risk
  `high`, with the body's optional `note`. Where people is reviewed, a missing note is
  `validation.failed` on `note` and the unit keeps nothing. The seller role editor is not hooked.
- **A disable opens nothing.** It is a stop (like a wallet freeze): it never waits for a note and
  its `request` is always null.
- **Reverts never widen access** (Hassan's rule of #912 and #913). A role edit reverts only when the
  keys before are a subset of the keys now (removing keys or renaming); an admin's role reverts
  only to a role whose effective keys are a subset of the current role's, and never to the
  Platform Administrator role from another; an enabling reverts (the admin is disabled again,
  every session revoked and every open challenge voided through the same write as a disable,
  under the credential lock), and restoring `active` never runs. Each refusal is `not-permitted`
  (403 `system-requests.revert-not-permitted`, the request stays open).
- **Last holder.** A narrowing revert keeps `LastHolderPolicy`: it never leaves the Market without
  an active, verified Platform Administrator (that role confers every key, the role-management and
  review keys included); a revert that would is `not-permitted`. Editing a custom role cannot touch
  the system role.
- **Sessions.** A role revert keeps sessions (permissions are read on every request, R4); a status
  revert revokes them, as a disable does.
- **The decider.** The revert runs with the reviewer's (or withdrawing author's) context in
  system-requests' decision unit, after its step-up is spent. The decider's own role-editing keys
  are not asked for: the area's review key is the authority.
- **No decision about oneself** (Hassan M1). Each reverter answers `isInterested`: the admin is the
  subject of an `identity.admin-roles` or `identity.admin-status` request, or holds the role of an
  `identity.platform-role` request now (read in the decision unit). System requests then refuses
  approve and reject with `system-requests.own-subject`; withdraw by the author is unaffected.
- **Retired keys.** A key in a role edit's value before that the catalogue no longer declares is
  dropped before the subset check (it confers nothing), so the revert still runs.
- **Audit.** `identity.role.reverted` (removed keys, renamed, `requestId`),
  `identity.account-role.reverted` and `identity.account-status.reverted`, each with `requestId`.
- **Panel hints.** `GET identity/admin/team` and `GET identity/admin/roles` carry
  `review: {reviewed, risk}` (read outside any unit).
- **Wiring.** identity imports no module (ADR-0018 decision 4), so it reaches the recorder and the
  reverter registry through the port `platform/change-review/change-review.ts`, which
  system-requests implements and re-exports from its contracts.
- **Impact count** (19 Nov 2026): the reverter of `identity.platform-role` and the applier of
  `identity.platform-role-deletion` answer `impact` with the admins holding the role who can sign
  in (`RoleAssignmentRepository.countActiveHolders`, a count stopped at 10,001, in a read-only
  unit), only when the viewer holds `identity.admin-account.view` (checked through the
  authorisation port before any unit) and the viewer's own `ListPlatformRoles` lists the role; a
  count, never who. It returns null without reading once System requests' abort signal fired.
  The people reverters' dependencies gained `unitOfWork`, and `PeopleLabelReads` the
  `authorisation` port, for it.

## Creations and the role delete in System requests (2026-11-18)

Owner decision of 18 Nov 2026 ("mixed"): a create goes live at once and is reviewed after; a
delete waits for another admin's approval. Area `people`, always high risk.

- **Create a custom platform role** (`CreatePlatformRole`, kind `identity.platform-role-creation`,
  subject = role id, values `{exists: false}` before and `{exists: true, name, permissionKeys}`
  after): the review opens in the creation's serializable unit with the body's `note`; a missing
  note keeps nothing. A reject or withdraw deletes the role only while it confers exactly the keys
  it was created with (a rename alone does not matter) and nobody holds it: held is
  `not-permitted`, other keys `changed-since`, already deleted `gone`. Audited
  `identity.role.creation-reverted` (removed keys, `requestId`), event `role-deleted.v1`.
- **Invite an admin** (`InviteAdmin`, kind `identity.admin-invitation`, subject = invitation id,
  values `{exists: false}` / `{exists: true, roleId}`; never the address): the review opens in the
  invitation's unit (the mail counters roll back with a refused note). A reject or withdraw, under
  the acceptance's invitation lock: still pending (expired or not) it is revoked
  (`identity.invitation.reverted`, `requestId`); accepted, the account it created is disabled,
  every session revoked and every challenge voided, as the enabling's revert does
  (`identity.account-status.reverted`), never the last Platform Administrator who can sign in;
  revoked meanwhile or an account no longer active is `changed-since`; purged (only a pending one
  past its expiry, or a revoked one) is `gone`. The purge keeps accepted admin invitations (Hassan
  M1 on PR #1058): the row is the only link from the request to the account it created, it holds
  ids only (the address is cleared at acceptance), and there is one per admin ever invited.
  Accepted seller-side invitations are still purged 30 days after acceptance. The invitee (the account that accepted it, or the account of the invited
  address) may not decide it (`isInterested`).
- **Delete a custom platform role** (`DeletePlatformRole`, kind `identity.platform-role-deletion`,
  approval mode): every check of the delete runs first (reach, version, grant, `role.in-use`),
  then the unit files the proposal with `{name, permissionKeys, version}` and the `note` and writes
  nothing else: `role.delete-requested` with `request`, HTTP 202. One waits per role (409
  `system-requests.already-pending`, `details.pendingNumber`). The applier is registered with
  `identity.platform-role.delete` (system-requests checks the approver holds it); its `check`
  (read-only unit) and its `apply` (in the approval's serializable unit) re-read the approver
  (active, verified, the key, can edit the role, R1 and R11), and `apply` deletes only a role still
  at the asked name, keys and version (`changed-since`) and held by nobody (`not-permitted`),
  audited `identity.role.deletion-approved` as the approver with `requestId`.
- **Invite an admin with a sensitive role** (owner decision of 18 Nov 2026, 14:06Z; kind
  `identity.admin-invitation-sensitive`, approval mode). Sensitive is the existing R3/R11
  predicate, `GrantPolicy.needsSystemRole`: the role is the system role (the Platform
  Administrator) or confers a protected key, i.e. giving it needs the system role (the same rule
  `canGrant` applies; `roleIsSensitive` in `roles/granting.ts`, `sensitive` on the role catalogue).
  Every check of the invite runs first (actor, reach, grant, `account.exists`, the mail counters,
  one pending invitation per address); then the unit files the proposal with values `{roleId,
roleVersion}` / `{action: 'invite', roleId}` and the `note`, and stores the invitation **held**
  (`invitations.held_for_approval`): pending, with the address as every pending invitation keeps
  it, but without `identity.invitation-issued.v1`, so the mail handler never sends it and no token
  exists. Audited `identity.invitation.proposed` with `requestId`; `invitation.proposed`, HTTP 202.
  The domain refuses to dispatch, re-send or accept a held invitation, and the mail handler skips
  one; the team list shows it `awaiting-approval` with re-send denied. The address stays out of
  the request's values, the audit rows and the logs. **Approval** (applier registered with
  `InviteAdmin`'s `allOf` keys; `check` in a read-only unit, `apply` in the approval's serializable
  unit, under the acceptance's invitation lock): the approver is an active, verified admin with
  the invite key who could give the role now (`roleGrantVerdict`: R1, R3, R11), the invitation is
  still held for the same role (`changed-since` once revoked or replaced), the role is at the
  asked version (`changed-since`; deleted is `gone`), the inviter could still issue it and the
  address has no admin account yet (`not-permitted`). Then it is released (the issue event at the
  next version, so the mail and its token follow) and audited `identity.invitation.approved` as
  the approver with `requestId`. The mail counters are spent when it is asked for (one mail per
  approval). **Reject or withdraw** send nothing; the held row stays pending until the inviter
  revokes it ("Cancel invitation" on the team list, allowed on a held row; it frees the address at
  once) or, as a never-sent invitation, it passes its kind's lifetime (then a new invitation
  replaces it and the hourly purge deletes it). Releasing it lazily when a new invitation meets a
  held row whose proposal is closed (Hassan, PR #1081) needs a way to read that proposal: the
  platform port offers none (`openReview`, `areaPolicy`, `proposeChange` only), system-requests
  publishes no decision event, and identity imports no module, so it is a documented limit until
  the port gains a proposal read or a decision event. An approval later than that lifetime answers
  `gone`: invite again. The invitee (the admin account of the address, if one exists) may not
  decide it. Where people is off, the invitation is issued at once as any other.
- **Where people is off** the three routes behave as before (`request: null`, the delete at once).
- **Not reviewed:** revoking an invitation (it only narrows access), re-sending one, the first-admin
  routine (system actor), the seller role editor.
- **Second admin (owner decision 22 Nov 2026).** Where people is reviewed, a Market with one admin
  could never add a second one: the invitation waits for another admin's approval and the author
  never approves their own. The operator command `identity-admin second-admin --market <id> --email
  <address>` (`IssueSecondAdminInvitation`, rule `system`, after the operator line) closes that gap
  once: only while the Market has exactly one admin account, active and an active holder of the
  Platform Administrator role, and no pending admin invitation at all (expired included), in one
  SERIALIZABLE unit. It issues a Platform Administrator invitation with that admin as inviter, so
  acceptance re-checks a live inviter like a panel invitation and never takes the first-admin path
  (Hassan L3). Not filed as a System request: the operator is the second pair of eyes. Audited
  `identity.invitation.issued` as `SYSTEM`; the address is never logged. Once the second admin
  exists the command answers `second-admin.not-bootstrap`.
- **Labels.** A created or deleted role shows its name (to an admin who may list roles); an
  invitation shows the display name of the admin who accepted it, a pending one shows none.
- **Panel.** The role editor asks for a note on create and in the delete dialog where people is
  reviewed, and on 202 says "Sent for approval (SR-n)" and keeps the role; the invite dialog asks
  for a note (from the team list's `review`) and announces the request. For a sensitive role
  (`sensitive` of the role catalogue) where people is reviewed, the invite dialog says another
  admin must approve it and nothing is sent until then, its button reads "Send for approval", and
  the 202 announces "Sent for approval (SR-n)" only; the team list shows "Awaiting approval".

## Seller sign-up switch (sign-up journey PR 0.4, 2026-12-25)

- Admin panel, Settings, Seller sign-up decides whether people can create a seller account
  themselves (`settings`, code `seller-sign-up`; `docs/modules/settings/notes.md`). `identity` imports
  no module, so it asks the platform port `SELLER_SIGN_UP_SWITCH`
  (`platform/market-config/seller-sign-up-switch.ts`), which `settings` provides, before it opens a
  unit. With no stored switch the Market's config decides; unreadable, or neither there, is closed.
- **AU starts closed**: until an admin opens it, nobody can create a seller account there. Before
  opening it: the phases of the seller sign-up journey marked "before real sellers", and seller
  onboarding switched on for the area.
- Closed, `RegisterSeller` answers `seller-sign-up.closed` (403) before it checks, hashes, counts or
  reads anything, so the answer is the same for every address. Sign-in, email confirmation, "send it
  again", team and Seller Owner invitations and "Add seller" are not affected.
- `GET identity/seller/sign-up` (use case `identity.view-seller-sign-up`, anonymous) answers
  `{ open, password: { minLength, maxLength }, businessIdentifierScheme }`. The buyer site's `/sell`
  and the seller panel's `/sign-up` show the form or a closed message from it; when the read fails
  they show the closed message. Deploy the API before the site and the seller panel.
- Local copies written by `scripts/dev-panels-market.mjs` have it open, because the pilot, the demo
  and operational data loaders and the end-to-end tests create sellers through sign-up.

## Storefront customer sign-up (G-32, 2026-11-27)

The buyer site's Create account form is live (CUS-01, `ux.md` F1, A2 to A4):

- **A2, customer variant**: email and password only (the API refuses a name). The password rule
  shown is the request Market's, read from the new public route `GET identity/customer/password-rules`
  (use case `identity.view-password-rules`, anonymous, `{ minLength, maxLength }` from
  `identity.password` in the Market config). Nothing is hard-coded: until the API answers, no number
  is shown and the API's own check decides. The Settings password change uses the same rule.
- **A3**: after `sign-up.accepted` (the same answer for every address) and after a log-in answered
  `email-verification-required`, the form shows "Check your email" with "Send it again"
  (`POST identity/customer/verification-email`).
- **A4**: `/account/confirm-email` (the Market's `links.targets.customer.verify-email`) reads the
  token from the fragment, removes it from the address bar, asks for the password and calls
  `POST identity/customer/confirm-email`, which signs in, and goes back to the page Create account
  was pressed on (john, 23 Dec 2026). That page is kept in the browser's local storage for 48 hours
  (`apps/web/src/account/return-path.ts`); on another device the buyer goes to the
  home page. On a shared computer, a link another buyer confirms within the 48 hours goes to the
  page the first one kept (accepted: only a path of this site, no account data). `link.rejected`
  shows "This link cannot be used" with a new link for any address. `/account/sign-in` (the `sign-in` target) redirects to
  `/account`.
- The relay (`apps/web/src/storefront/session-relay.ts`) allows the three new routes; these calls,
  like sign-in, carry no CSRF token (the API checks their origin).
- Deferred: the storefront's "Forgot password?" is still sample and `/account/reset-password` does
  not exist (register item `FE-20261127-storefront-password-reset`).

## The mark of an erased customer's address (marketing 3.2, R22)

- **Why.** Somebody who deletes the account and signs up again gets no second first-order discount and
  no second friend reward. Nothing else may be decided with it: sign-up, sign-in and orders never ask.
- **What stays.** `identity.email_marks`: an HMAC-SHA-256 of the normalised address under its own key
  ring (`IDENTITY_EMAIL_MARK_HMAC_KEY_K1` to `K3`, `.env.example`), with the purpose and the Market in
  the input, the key version and the expiry. No account id, no address, a random row id. It is
  pseudonymous, not anonymous: who holds the key can test an address against it.
- **When.** In the unit that erases the account, for its address and the former ones (a confirmed
  email change keeps the old address as a mark on the living account; the cut turns it into a one-way
  row). An address nobody confirmed leaves none, so nobody can mark somebody else. Accounts purged
  unverified leave none.
- **How long.** The law rule `email-mark` (ADR-0076; it starts from `identity.erasedEmailMarkDays` of the Market, AU 730
  days). A changed rule is for later erasures: a mark keeps the end it was written with. Without a rule no new mark is
  written; when it cannot be read, the erasure waits. The end is cut
  back to the start of that month: the exact instant would lead to the erased account through its
  audit row. The hourly `identity.purge-expired` deletes the rest. **Before the first real erasure** a
  lawyer confirms the period and the privacy notice names the mark. The lawyer agreed to the 730 days (26 Dec 2026) and
  the AU starting text names the mark (section 8). **Still open**: the Delete account page must name it too.
- **Who asks.** `IDENTITY_FACADE.ownAccountReturned(context)`: the session's own account, yes or no.
  `access.unavailable` when no key is set, or a kept mark was made with a key that is no longer set: no
  reward then. The customer is never told that an earlier account existed. A later loyalty module asks
  the same method, in a customer session.
- **The key** is a release condition: API and worker need the same ring before the first real erasure.
  Without one an erasure goes on and leaves no mark, for good, and nobody gets a first-order discount
  or a friend reward (`identity.email-marks.not-configured` at start). A development stack that shows
  the first-order discount sets the example key.
- **Rotation.** Add the next version and make it the current one. Drop the old key once no row with an
  expiry has its version; marks of living accounts' former addresses under it are then lost, and are
  deleted when such an account is erased.
- **Not covered.** A new address (or `name+1@`) is a new person here; the card, phone and address
  comparisons of the friend referral catch part of that. An older mark of a former address and a newer
  one under another key are not matched with each other. Shops' own discounts for their new customers,
  coupons, cashback and public offers do not ask.
- Migration `20261225173100_identity_email_marks`; its `down` loses the marks for good. A version
  before this one does not purge the table: after a long rollback delete the expired rows by hand.

## The buyer's confirmation before spending store credit (marketing 3.1e, ADR-0066)

- `POST identity/customer/credit-confirmation` mails a code to the signed-in buyer's verified
  address; `POST identity/customer/credit-confirmation/verify` `{ code }` confirms this session.
  Both need the session cookie and its CSRF token. No request or answer holds an address.
- Rules: Market config `identity.creditConfirmation` (`enabled`, `lifetimeMinutes`, `freshMinutes`,
  `lockHours`); the code's own rules are those of `identity.emailCode`. Australia ships with
  `enabled: false`: the routes answer 404 `credit-confirmation.unavailable` and the check refuses.
- `IdentityFacade.creditSpendCheck(context, { aboveLimit })` is the only way another module asks.
  Call it before anything is reserved or held, and let credit through only on `allowed`. It uses
  nothing up. `ordering` calls it at checkout (docs/modules/wallet/notes.md).
- `identity.accounts.sign_in_changed_at` starts the lock. A new way to sign in, or a new way to
  change one, must call `CreditConfirmationRepository.recordSignInChange` in its own unit; today:
  change password, reset password (also the first one), confirm an email change, connect a
  provider. Making an account and a silent re-hash do not count.
- `recordSignInChange` and the check of a code both take the account's row first, so whichever
  comes second sees the other: no confirmation outlives a change.
- `identity.credit_confirmation_codes` holds one row per session with the HMAC only. Rows are
  purged by `identity.purge-expired` and go with their session.
- Every check of a code writes a sign-in record (`CREDIT_CONFIRMATION_OUTCOMES`) for security. The
  customer's sign-ins in the admin panel leave them out: nobody signed in or failed to.
- The hourly cap of mailed codes (`email-code.global`) is shared with the sign-in code. Review its
  number before the switch goes on, or a busy sale could stop sign-in mails. See "Safer sending of
  emailed codes" below.
- Deployment: switch it on only when every API and worker node runs this version. An older node
  does not record a change of the sign-in details, so it would start no lock.
- The owner approved the text of the code mail and of the sentence about the lock in the "password
  changed" and "email changed" mails on 25 Dec 2026. The sentence is written only where credit can be
  spent.

## Two-step sign-in before the seller's approval (ADR-0071 decision 2; seller sign-up PR 3.1a, 2026-12-25)

- `identity.start-seller-second-factor-enrolment` is open to the Seller Owner while the seller is `pending`,
  whether or not the application was sent. identity reads its own committed state and never asks sellers, so
  this does not depend on `SELLER_DRAFTING_BEFORE_APPROVAL`. A rejected seller gets `access.seller-not-approved`.
- The state is read again in the closing unit under the seller access row's lock, taken after the credential
  lock, the order of a sign-in. A rejection takes that row before it voids the account's challenges, so no
  enrolment challenge survives it, and the anonymous confirm step needs no check of the state.
- Turning two-step off and new recovery codes stay closed until the approval. The Security page says so.

## Facebook sign-in for buyers (25 Dec 2026)

- Built and switched off (Settings › Buyer accounts › Buyer sign-in). It works only with the admin switch,
  the app's id and secret (Settings › Connections, or `FACEBOOK_SIGN_IN_APP_ID` / `_SECRET` on the server) and the Market's `socialSignIn.facebook.redirectUri`.
- Facebook does not say whether it verified an address, so we ask for no email and never use one. A Facebook
  user we do not know opens and joins no account: the callback answers `email-needed`, the buyer logs in or
  signs up with an emailed code, and then connects Facebook once (the `link` flow). Later log-ins are direct.
- Because no email can be compared, a connect needs a session signed in at most 60 minutes ago
  (`session.not-recent`, shown as `session-old`). It also locks store credit for a while, like any change of
  the sign-in details.
- Proof of the person: `debug_token` called as the app (valid, our app, a user) and the ID token's nonce,
  audience, expiry and the same user. Its signature is not checked: it comes over TLS from Facebook's token
  endpoint (OpenID Connect Core 3.1.3.7) and Meta documents no key set for this flow.
- Data deletion: Meta accepts the address of a page with instructions; there is no callback route. We hold only
  the app-scoped user id, and it goes with the account.
- The Graph API version is one constant (`facebook-sign-in-provider.ts`). Meta retires a version about two
  years after its release; this one must be raised before then.
- Before the switch goes on: FE-20261225-buyer-facebook-before-on.

## Erasing a seller that was never approved (sellers R-9, seller sign-up journey 0.6a)

- `SellerAccessContract.eraseSellerAccess(context, sellerId)`, for the system actor only; it
  cannot be undone. The purge of `sellers` (0.6b) calls it from its handler of
  `sellers.seller-file-purged.v1`. No Market has a retention period yet, so nothing is purged.
- Refused `seller-access.not-erasable` unless the seller is `pending` or `rejected` and no decision
  shows an approval, ever. An unknown, unregistered or other Market's seller is `seller.unknown`.
  Safe to call twice (`seller-access.already-erased`). An error thrown means nothing was erased.
- Gone: every member's account with its credential, sessions, links, second factor and role, the
  memberships, the seller's invitations, the data keys of the accounts and of the seller. The
  address can sign up again at once. A customer account with the same address is not touched.
- Kept: the `seller_access` row (`erased_at` set) and its decisions, as ids and codes, their reasons
  unreadable; the step-up rules and team access steps of the seller (ids and switches only); the
  sign-in records until their own retention ends; the audit rows.
- `sellerLastActivity(context, sellerIds)`, system only: the state of each seller and when it last
  changed, a member joined or an invitation was made. The purge counts that as work on the application.
- `sellerApprovedSpansOf(context, sellerIds, from)`: when each seller was approved since `from`, from its
  decisions with the present state last. A seller approved by the system has no decision for it: one whose first
  decision is a suspension counts as approved until then. For `sellers`' `sellingSpansOf`.
- **What `sellers` checks.** `identity` knows neither the period nor the activity on the file, and a seller that
  applied again is `pending`, so still erasable here: `sellers` checks both and deletes the file in
  its own unit first. What is sealed under the seller's key is unreadable afterwards, so nothing
  that must survive may be sealed under it. No event is published.
- **The time between the two units.** The erasure comes later, from an at-least-once
  handler, and until then the seller is registered and can sign in, and
  `backfill-seller-files.use-case.ts` makes a new file for a registered seller without one. A
  delayed event could then erase a new application. So `sellers` writes a lasting mark
  (`sellers.purged_applications`) with the deletion of the file, and the database refuses a new file for a
  marked seller. `seller.unknown` and `already-erased` both count as done (Hassan M1, Mojtaba L2).
- Between the purge and the erasure `InviteSeller` (for an existing seller) and `AllowSellerReapply` ask `sellers` for
  its mark (port `PURGED_APPLICATIONS`, bound by `SellerPurgeMarkBindingModule`) and answer `seller.unknown`.
- A new read of `identity.seller_access` for "registered" sellers must also filter
  `erased_at IS NULL`; in the domain `SellerAccess.isRegistered` covers both.
- Migration `20261225185400_identity_seller_access_erased`: one nullable column and a CHECK. Its
  `down` leaves an erased seller as one that was never registered. The code that calls the erasure may
  ship only after every API and worker node runs this version: an older node would still list the
  seller, fail on its approval and could store a new invitation for it (Mojtaba M2).

## Where an account was created (guest sign-up PR 1.2, 2026-12-25)

- The three requests that create a customer account take an optional `source` (`popup`, `cart`, `checkout`, `follow`,
  `other`) and, with it, an optional `arm` (`A`, `B`): `POST identity/customer/sign-up` and
  `POST identity/customer/email-code/sign-up` in the body, `GET identity/customer/social/:provider/start` in the query.
  An unknown value, or an `arm` without a `source`, is a 400. They are separate from the `source` of a code request,
  which is still not stored.
- For Google and Facebook the values cross in the API's own flow cookie, after the secret: `-<source>` or
  `-<source>-<arm>`. A part that is not in the lists is ignored. Connecting a provider to an account carries nothing.
- `Sec-GPC: 1` drops both (at the start and again at the callback). A malformed value is refused either way.
- Stored in `identity.sign_up_sources`, one row per account, only when the request creates the account, in the same
  unit. An unconfirmed account that is signed up again, or claimed by its owner, gets what the last sign-up said, or
  loses its row. No event, log line or facade of `contracts/index.ts` carries it. The answer never tells whether it was kept.
- The row lives at most 35 days: reporting's roll-up counts the UTC day 30 days later and has it deleted
  (`contracts/sign-up-sources.facade.ts`); `identity.purge-expired` deletes every row 34 days after its day whatever
  the roll-up did; erasing the account deletes it by the cascade.
- That contract is for reporting's roll-up only. dependency-cruiser and
  `test/contracts/guest-sign-up-handoff.contract.spec.ts` refuse another reader: a place or a group must never feed
  a reward, a price or targeting. It is not `marketing.account_sources`, which decides rewards.
- For PR 1.3: the provider start is a GET, so `source` and `arm` are in its address. The site leaves both out under
  `Sec-GPC`, the relay's `socialQuery` drops them then too and passes only the listed values, and access logs in front
  of the site and the API must not keep the query.
- Before a site sends the fields: every API node runs this version. An older one refuses the unknown body fields, and a
  flow cookie with a part that reaches an older node ends in "expired". So: migration, all API nodes and the worker, then the site.
- Before the popup is switched on: the privacy policy names the place and the group, and the cookie page
  names the group. Both AU starting texts do (privacy: section 4, "How you joined"); they must be published first.

## Safer sending of emailed codes (guest sign-up PR 0.1, 2026-12-25)

- `POST identity/customer/email-code` takes an optional `source`: `popup`, `cart`, `checkout`, `follow`
  or `other` (absent means `other`). An unknown value is refused (400). It is used for the limits and the
  log only: it is not stored, not in an event and never changes the answer.
- One Market has one hourly number of mailed codes, `identity.emailCode.hourlyCap`, for every source and
  for the store credit confirmation. The popup may use `popupSharePercent` of it (AU 40), so a used up popup
  leaves the rest to checkout and the log-in page.
- The browser sends `source`, so a caller can lie. The share protects honest load only. It is no defence
  against abuse: that is edge bot control (FE-20261129-edge-waf-bot-control). No CAPTCHA (ux.md).
- The popup's share is counted in the same throttle table under a key that carries the start of the Market
  counter's window. Both numbers therefore always begin and end together.
- A code request that sends no mail (the 45 second gap, the hourly number or the popup's share) gives its
  count back to the address. It stays counted for the network address, so asking without end is still limited.
  The store credit confirmation does not give its count back.
- When the limit of the network address refuses a mail, the address is not charged. This holds for every mail
  with these two counters (codes, sign-up, password reset), so nobody can use up another person's mails
  after their own network address is stopped.
- Alerts go to the admins who may see Buyer sign-in settings, in the bell (`admin.email-code-cap`, urgent at
  launch): at 50% and 80% of the hour's number, at the first refused mail, and when the popup's share is used
  up; each at most once per window. The event is `identity.email-code-cap-alerted.v1`. A Market whose admins
  already saved their own list of urgent alerts must add the new kind there.
- The answer is the same for every address and also when no mail was sent, so the site never promises a code:
  "If we can send a code…", with the password and Google beside it. When codes are locked for an address the site shows only the ways that work: password, reset, Google.
- Before the popup is switched on: edge bot control live; `hourlyCap` sized from the expected peak and the
  mail provider's quota; the privacy
  policy names the sign-up source and the cookie page the comparison group. Send `source` only when every API node
  runs this version: an older one ignores it, so the popup would have no share of its own.

## Checkout step 1: the account in the page (guest sign-up PR 2.1, 2026-12-26)

- A guest at checkout types the email, the code and the Welcome step inside the Account step of the page
  (`AuthForms` with `inline` and `codeSource="checkout"`). The step's title stays "Account". No dialog
  opens. A session that ends at Pay still opens the log-in dialog, over the same step.
- One browser has one code request: the code cookie. The site therefore remembers in the tab which address
  it last asked a code for (`apps/web/src/account/pending-code.ts`, sessionStorage `mp.email-code`: the
  address and times, never a code). Every form with emailed codes writes it, so checkout goes on with a code
  asked for in the log-in dialog, in the popup (PR 1.3) or before a reload, and mails nothing again.
- It lives as long as the code, ten minutes at most, and is removed when the code is accepted (also on Welcome), at sign-in, sign-out, "Change email" and
  when the API says the request ended (expired, tries used up, locked, account disabled). Only `inline` forms
  read it. When another form asks for a code or gives its request up, the step in the page starts again
  (`onOtherFormsCode`); a dialog that is only opened and closed leaves it alone. Closing the sign-up popup
  leaves it too; the popup keeps its own "open again after a reload" note.
- Before the session is read the step shows no form, so a signed-in buyer never sees one; after 5 seconds it shows it anyway.
- Deploy: every API node must run PR 0.1 before this site, or the start call with `source` is refused or ignored.

## Why the log-in dialog opens (guest sign-up PR 2.2, 2026-12-26)

- `setLoginOpen(true, reason)` of the store carries a closed `LoginReason` (`apps/web/src/account/login-reason.ts`):
  cart, follow (with the store's name), my stores, sellers list, club, assistant, food preferences, deliver to,
  join (a store's invite), invite (a friend's) and pay. The first step of the dialog takes its title and one line from `account.auth.why.*`; the code,
  Welcome and password steps keep their own titles. Closing the dialog forgets the reason. A plain Log in has none.
- `pay` (the session ended at Pay) keeps the general title, because checkout says why behind it.
- The reason also sets the `source` of the code request: cart, follow and checkout (`pay`); every other one sends
  none, which the API counts as `other`. Deploy: every API node with PR 0.1 first, then this site.
- The cart page shows a guest "Shopping on another device later? Save this cart" above Checkout, in place of the
  old note under it. A request without a session cookie has it from the first paint, so Checkout does not move;
  with one it waits for the session read. After a log-in from there it says that the cart is in the account, once
  the account's cart is read (`accountCart`). A new place that needs an account adds a reason and its two texts.

## Access states of all sellers (seller map PR 2, 2026-12-25)

- `SellerAccessContract.sellerAccessStates`: id, state and since when, of every registered seller of the Market that is
  not rejected. Key `identity.seller-access.view`, checked again in the read. No name or address. For `sellers` only.

## Signing up in the popup, and where an account came from (guest sign-up PR 1.3, 2026-12-26)

- The code steps are one hook, `apps/web/src/account/use-email-code.ts`; the log-in form and the sign-up popup
  draw it (`docs/modules/storefront/storefront.md`, "Guest sign-up PR 1.3").
- `source` and `arm` of a new account (`account/sign-up-origin.ts`) go with every way to make one: code,
  password, Google and Facebook. The site sends them **only from a browser in a comparison group**, so nothing
  is sent before a sign-up popup runs and the privacy policy says so, with Global Privacy Control, or where
  somebody logged in before. The relay passes only listed values on a provider's start, and none with `Sec-GPC`.
  The `source` of a code request is separate and as before.
- `mp-been-here` (localStorage): a yes that somebody logged in on this browser, written by a log-in (code, password,
  Google, Facebook), 90 days,
  deleted at log-out and when the account's deletion is asked for. It only changes the popup's title and leaves
  the browser out of the comparison; it is never sent.
- A log-in at Google or Facebook that was cancelled, came too late or failed takes a guest back to the page they
  pressed the button on (checkout too), with a line that says so (`account/social-return.tsx`).

## Seller sign-up with an emailed code (ADR-0071 decision 6; seller sign-up PR 1.1, 2026-12-25)

The pages are in the next section. `POST identity/seller/sign-up` with a password and its `ml1_` links stay in
the API: the test data loaders use them, and links in mails already sent must work.

| Route under `identity/seller/sign-up/code` | Body | Answer |
|---|---|---|
| `POST` (also from the storefront, HF14) | `displayName`, `email` | 202 `seller-sign-up.code-sent` with `reference`, `expiresInSeconds`, `resendAfterSeconds` |
| `POST open` | `reference` | 200 `seller-sign-up.opened` with the email and the times; sets `__Host-sign-up-seller-<MARKET>` |
| `POST resend` | `{}` | 202; the same browser keeps the request |
| `POST verify` | `code` | 200 `password-required` (`email`, `windowSeconds`) or `account-exists` |
| `POST password` | `password` | 200 `signed-in` with the session cookie; `account-exists` (409) |

- The first step creates a request, not an account, and reads no account. The answer, the mail and the work
  are the same for every address. Who already has a confirmed account is told only after the right code.
- The reference (`sr1_`) and the browser token (`sc1_`) are 32 random bytes; only hashes are stored. The code
  is minted while the mail is written, and only its keyed hash is kept, under an HMAC domain of its own, so no
  buyer code or cookie fits here.
- The table is separate from the buyers' (`docs/design/data/identity.md` 3.14). The build brief asked for a
  population column; the reasons for the difference are there.
- Limits (`identity.sellerSignUpCode`): the seller population's own counters for mails and wrong codes, and an
  hourly number of its own (AU 100, our figure). When it is reached no code goes out and an error with
  `alarm: 'abuse'` is logged; an admin bell is FE-20261225-seller-code-cap-bell.
- A request held by a limit (a second press within 45 seconds) gets the same answer with a reference that
  opens nothing, and the first request still works.
- After the right code nobody else can end the request by asking for a code for the same address: until the
  password is set or its window ends, such a request is held. Someone who loses that
  browser waits up to 30 minutes. Of two checks of one code at once, one gets `code.expired`.
- Accepted (Hassan, low): a reference that opens nothing tells a stranger who tries it that somebody asked for
  a code for this address a moment ago, or is choosing a password now. A used up mail limit looks the same.
- Before seller sign-up opens in Australia (Hassan): a stranger can lock an address for 24 hours with ten
  wrong codes, or use its three mails an hour (FE-20261225-seller-code-address-lockout), and the hourly number
  is cheap to use up (the bell above).
- A verified request compares the code again on a second press or a reload; any other six digits are refused.
- The password step claims a sign-up nobody confirmed: password, name, second factor, links, challenges,
  sign-in counters and sessions of whoever made it are gone, and its seller stays the same one. A confirmed
  account is never changed, also when it was confirmed after the code was entered.
- The sign-up switch is asked at the first step, at a new code and at the password step. Closed: 403
  `seller-sign-up.closed`.
- There is no route that tells a page the state of a request.
- Deploy: the migration first, then every API and worker node, before any page calls the routes: an old worker
  does not know the event of the mail.

## Admins who count as one of two (tax section PR 1.1, 2026-12-26)

- `settledPlatformAdmins(context)` answers the active Platform Administrators with a second factor who have held the
  system role for at least `SECOND_ADMIN_WAIT_HOURS` (72); enabling a disabled account
  starts the wait again (`accounts.enabled_at`). A custom role with the same keys does not count. Only
  `settings` uses it, for "Second admin required" (`docs/modules/settings/notes.md`, "Tax settings"), and
  `promotions`, for who approves a coupon above a limit.
- `adminAccountSettled(context, accountId)` (2026-12-27) says whether an admin account has held any platform role
  for the same 72 hours: who asks for a coupon above a limit. Staff with a custom role may ask, so this is wider
  than the list above; it only stops an account made for the occasion. A new role starts the wait again.

## Seller sign-up: the pages (seller sign-up PR 1.2, 2026-12-26)

- `/sell` on the buyer site asks for the name and the email only. Its server action starts the request and
  answers with the panel's `/sign-up/code#<reference>`; the origin is the one of `SELLER_SIGN_IN_URLS`. The
  button stays busy until the browser has left, so a double press starts one request.
- The panel's `/sign-up` is the same short form, for "Use another email" and "Start again".
- `/sign-up/code` (`apps/seller/src/auth/sign-up-code.tsx`) takes the reference out of the address bar, posts
  it once, and shows the six boxes, then "Choose a password". Saving it signs in and opens `/`, which sends a
  new seller to the application. The panel's relay lists the five routes one by one; the old
  `identity/seller/sign-up` is no longer one of them.
- What the tab remembers (`pending-sign-up.ts`, sessionStorage `mp.pending-sign-up`): the step, the address
  and times by the device's clock. Never the reference, the code or the password. A reload, or a phone that
  drops the page during a visit to the mail app, comes back to the same step. It goes away at the end, or when
  the API would refuse it. A locked address is remembered too, so a reload does not advise a new code.
- A refused reference (second request within the gap): when this tab still has a sign-up open, the page names its
  address and asks whether to go on, as it may be somebody else's. Otherwise "Let's start again". An address that has an account is told so only after the right code.
- A reload after the last try shows the boxes again; the API then answers with the same message.
- `useLinkToken` removes the fragment twice: at once, and again when the Next.js router listens, or the router's
  next refresh would write the token back. The admin panel and the buyer site have the same hook.
- The page never says that a mail was held back, only the rule: a few codes an hour to one address.
- Accepted for now (Hassan, low; FE-20261225-seller-code-cookie-swap): one browser has one sign-up cookie. A
  link with somebody else's fresh reference ends the sign-up of the tab beside it, and of two tabs that both
  entered a right code, the older one sets the password for the newer address.
- The countdown is worked out from the time, not counted, so it is right after the phone slept.
- Browser test: `packages/storefront-e2e/seller-onboarding.e2e.ts`, phone and desktop. The stack now runs the
  seller panel, and signs the client address of the buyer site and the seller panel.
- Deploy: every API node with PR 1.1 first, then the seller panel, then the buyer site. A `/sell` page opened
  before the deploy fails its send once ("Please try again") and works after a reload.

## Google One Tap: the API (guest sign-up PR 4.1b, 2026-12-26)

Built and switched off. It is on for a Market only with all of: the legal topic `google-one-tap` open (Adviser answers, ADR-0073 decision 4.6; on hold in code until the Google client is pinned), the
server's Google keys, `google.redirectUri`, and the admin's Google switch. Every route asks again, so switching off also
stops what is under way (404 `sign-in-provider.not-configured`). `GET .../social/providers` carries
`googleOneTapClientId` only while it is on.

| Route (`POST identity/customer/social/google/one-tap...`) | Body | Answer |
|---|---|---|
| `/start` | none | 200 `one-tap.started` + `nonce`; sets the flow cookie; stores nothing |
| `` (the root) | `{credential}` | 200 `signed-in` + `csrfToken` and the session, `link-required`, or `confirm-needed` + `windowSeconds` and the ticket cookie |
| `/confirm` | optional `source` (`other`), `arm` | 200 `signed-in` + `created` + `csrfToken` and the session, or `link-required` |
| `/dismiss` ("Not now") | none | 204; deletes the ticket, also when One Tap is off |

- Refusals: 400 `one-tap.rejected` (any doubt about the credential, a second use included: start again), 400
  `one-tap.expired` (confirm: start again), 403 `account.disabled`, 409 `session.exists`, 413 above 4 KiB, 503 (try
  again; the cookies stay). The log line has the exact internal code.
- Cookies `__Host-one-tap-customer-<Market>` (the secret the nonce is derived from) and
  `__Host-one-tap-ticket-customer-<Market>` (the ticket), both `SameSite=Strict`, 10 minutes.
- No account exists before `/confirm`. An address that has an account is never connected: `link-required`.
- A credential works once and for 10 minutes after Google issued it (table `identity.one_tap_tokens`). A credential of
  the redirect flow fails here and the other way round: the two nonces are derived under different labels.
- The credential, nonce, ticket, address and Google id are in no log and no error, and in no answer except the nonce of
  `/start`. Google's name and picture are not stored.

For the site (built in PR 4.1c: docs/modules/storefront/storefront.md, "Google One Tap on the site"):

- The relay must send the customer session cookie, if there is one, to `/start`, the root and `/confirm`, or refuse such
  a request itself. The API cannot see a session the relay holds back, and `session.exists` protects it from being
  replaced.
- The relay's strict same-origin check is part of the design: the API checks `Origin` and `Sec-Fetch-Site` as for every
  customer route, which lets a request with neither header through.
- The page shows the address of the confirm step from the credential it already holds; the API never answers it.
- Send `source: 'other'` and the browser's `arm` with `/confirm`, neither under Global Privacy Control.
- Deploy: the migration, every API node and the worker, then the site; the Market switch last.
- The page of the buyer documentation, marked "Off by default": `buyer/account/quick-google-sign-in`.

## Forms with credentials

- Every form in a file with a password, one-time code or email field says `method="post"`, or hands a server
  action to `action`, which React posts: in the panels, the
  agent portal, the buyer site and `packages/ui`. Without it, a form sent before the page's script runs is a GET:
  the password lands in the address, the browser history and the access logs.
- Such an early send does not sign in: the server answers with the same page, and the person sends it again.
  Browser test: `packages/storefront-e2e/sign-in-before-script.e2e.ts`. The buyer site draws its password and code
  forms with the script, so there the rule is a second line of defence.
- When the session has ended meanwhile, the page's redirect repeats the POST, so `/session-ended` answers POST too.
- `scripts/check-credential-forms.mjs` (part of `pnpm boundaries`) enforces it. It reads each file by itself, so a
  field drawn by another file still needs a reviewer's eye.

## How far a seller sign-up got (seller sign-up PR 4.2, 2026-12-26)

- `identity.seller_sign_up_journeys` holds one row per sign-up with an emailed code: when it started, when the email was
  proven, the seller that came of it, and whether the address had an account. No address, name, code or token.
  `seller_sign_up_requests` cannot answer this: its rows live about an hour.
- The rows are written in the unit of the step itself, so an attempt that is rolled back leaves none. A new code of a sign-up
  still under way keeps the first start.
- Whether the address had an account is written only once the right code is entered, and is in no answer to a visitor.
- Reporting reads them through `IDENTITY_SELLER_SIGN_UP_JOURNEYS` (rule `system`, ids and times only).
  `identity.purge-expired` deletes them after 35 days.

## Whether a seller's owners use two-step sign-in (accounting 1.7, 2026-12-27)

- `SELLER_OWNER_SECOND_FACTOR.ownersSecured` (rule `system`, only for the payout run) answers yes or no per seller and
  nothing about the person. Every active owner must have an active, verified account with an ACTIVE factor.
- An unknown seller, a seller of another Market and a seller without an active owner are a no.
