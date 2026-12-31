import { auditField, defineAuditAction } from '@mondapac/shared-kernel';
import type { AuditActionDefinition, AuditEntry, Id } from '@mondapac/shared-kernel';
import { ACTING_ENDED_REASONS, SELLER_PANEL_REASONS, SELLER_PANEL_VIEWS } from '../acting-session';
import { INVITATION_KINDS, SELLER_ACCESS_STATES, SELLER_ORIGINS } from '../events';
import { ROLE_KINDS, ROLE_SCOPES } from '../role';
import { STEP_UP_ACTION_KEYS } from '../step-up';

// The audited actions of identity (docs/design/domain/platform-audit.md 5; identity design
// 10.1), registered at boot with `registerAuditActions('identity', IDENTITY_AUDIT_ACTIONS)`
// and written through identity's own AUDIT_WRITER in the unit of the change. Ids, codes and
// flags only: never an email, a name, a role name or a reason (R5, VER-13, AC 12). Every new or
// changed action changes the checked-in catalogue snapshot, for the security review.
//
// Slice 6b: the retrofit of slice 5. Slice 8a-1: the seed-version upgrade. Later slices add
// their actions here (PA 5).

/**
 * A system or (slice 8a-1) default role was created by the seed routine for one hosted Market
 * (identity design 5.6; PA 5 row 1). Target: the role. Written once per role per Market, when
 * the role is created; a run that finds the role creates nothing and writes nothing. No backfill
 * (PA 5). A default role's keys are those of its seed file at `seedVersion` (a change raises the
 * version), so the row names them by version: the append-only test/contracts/role-seed.snapshot.json
 * keeps the keys of every version that shipped (Mohammad 2, Hassan M-1). A later change is
 * `identity.role.seed-applied`.
 */
export const RoleSeeded = defineAuditAction({
  action: 'identity.role.seeded',
  targetType: 'identity.role',
  actors: ['system'],
  after: {
    scope: auditField.enumOf(ROLE_SCOPES),
    kind: auditField.enumOf(ROLE_KINDS),
    seedVersion: auditField.integer(),
  },
});

/**
 * Most keys one seeded role may hold, and so most keys one `identity.role.seed-applied` row lists
 * as added, and as removed. `checkRoleSeed` and `checkRoleSeedKeys` refuse a seed role with more,
 * at boot and on every run (Mohammad 3, Hassan L-1). Since every version of a role holds at most
 * this many keys, an upgrade adds at most 40 and removes at most 40, however many versions a
 * Market that is behind jumps over (it goes straight to the file's version). The bytes are
 * bounded separately: a seeded role's keys must also fit the byte budget of
 * `application/roles/role-seed-budget.ts`, measured from this action's own encoding, so the
 * worst row fits the writer's 4 KB per side (PA W4; tested in
 * test/contracts/role-seed.contract.spec.ts). "Removed" is a subset of a previous version that
 * passed the same budget; if the budget formula changes, older snapshot entries are re-checked.
 */
export const MAX_SEED_KEYS_PER_ROW = 40;

/**
 * A newer seed version applied to a stored system or default role (identity design 5.6; PA 5
 * row 8a-1; Ali 2026-10-08: "compare seed_version, then an audited update", never
 * `ON CONFLICT DO NOTHING`). Target: the role. Written in the unit of the update, one row per
 * role per upgrade; an equal or older stored version writes nothing. The keys are permission
 * keys known to the registry or its retired list (W4); never the role's name (R5).
 */
export const RoleSeedApplied = defineAuditAction({
  action: 'identity.role.seed-applied',
  targetType: 'identity.role',
  actors: ['system'],
  before: {
    seedVersion: auditField.integer(),
  },
  after: {
    seedVersion: auditField.integer(),
    addedKeys: auditField.listOf(auditField.permissionKey(), MAX_SEED_KEYS_PER_ROW),
    removedKeys: auditField.listOf(auditField.permissionKey(), MAX_SEED_KEYS_PER_ROW),
  },
});

/**
 * The seed changed the keys a default seller role offers to stores that must confirm them first
 * (seller panel upgrade 0.3; Hassan R15). Target: the role. Written in the unit of the change. No
 * member gains a key by it: a store's own confirmation is {@link TeamAccessConfirmedAudit}.
 */
export const RoleAdditionsSeeded = defineAuditAction({
  action: 'identity.role.additions-seeded',
  targetType: 'identity.role',
  actors: ['system'],
  after: {
    seedVersion: auditField.integer(),
    offeredKeys: auditField.listOf(auditField.permissionKey(), MAX_SEED_KEYS_PER_ROW),
    withdrawnKeys: auditField.listOf(auditField.permissionKey(), MAX_SEED_KEYS_PER_ROW),
  },
});

/**
 * The Seller Owner confirmed "Update team access": from now on the store's members hold the keys
 * their default roles offer up to `after.revision`. Target: the seller. The keys of a revision are
 * those of the role seed snapshot (test/contracts/role-seed.snapshot.json), which never change.
 */
export const TeamAccessConfirmedAudit = defineAuditAction({
  action: 'identity.team-access.confirmed',
  targetType: 'identity.seller-access',
  actors: ['authenticated'],
  before: { revision: auditField.integer() },
  after: { revision: auditField.integer() },
});

/**
 * The most keys a custom role may hold (slice 10): the cap of a seeded role
 * ({@link MAX_SEED_KEYS_PER_ROW}), so every row below lists at most this many keys, and the
 * role editor also keeps them within the same byte budget (`seedKeysCost`), so the worst row fits
 * the writer's 4 KB per side (PA W4). An edit adds at most this many and removes at most this
 * many: "added" is a subset of the new keys, "removed" of the old ones, both within the cap.
 */
export const MAX_CUSTOM_ROLE_KEYS = MAX_SEED_KEYS_PER_ROW;

/**
 * A custom role was created in the role editor (identity design 5.3 `.role.create`, 5.4 R5;
 * slice 10). Target: the role. The actor is the signed-in admin or Seller Owner. Ids, scope and
 * permission keys: never the role's name (R5, free personal text). `sellerId` is set only for a
 * seller-scope role.
 */
export const RoleCreatedAudit = defineAuditAction({
  action: 'identity.role.created',
  targetType: 'identity.role',
  actors: ['authenticated'],
  after: {
    scope: auditField.enumOf(ROLE_SCOPES),
    sellerId: auditField.optional(auditField.id()),
    addedKeys: auditField.listOf(auditField.permissionKey(), MAX_CUSTOM_ROLE_KEYS),
  },
});

/**
 * A custom role was edited (see {@link RoleCreatedAudit}): the keys put in and taken out, and
 * whether the name changed (the name itself is never in a row). Written only when something
 * changed.
 */
export const RoleUpdatedAudit = defineAuditAction({
  action: 'identity.role.updated',
  targetType: 'identity.role',
  actors: ['authenticated'],
  after: {
    scope: auditField.enumOf(ROLE_SCOPES),
    sellerId: auditField.optional(auditField.id()),
    addedKeys: auditField.listOf(auditField.permissionKey(), MAX_CUSTOM_ROLE_KEYS),
    removedKeys: auditField.listOf(auditField.permissionKey(), MAX_CUSTOM_ROLE_KEYS),
    renamed: auditField.boolean(),
  },
});

/** A custom role nobody held was deleted (see {@link RoleCreatedAudit}): the keys it held. */
export const RoleDeletedAudit = defineAuditAction({
  action: 'identity.role.deleted',
  targetType: 'identity.role',
  actors: ['authenticated'],
  before: {
    scope: auditField.enumOf(ROLE_SCOPES),
    sellerId: auditField.optional(auditField.id()),
    removedKeys: auditField.listOf(auditField.permissionKey(), MAX_CUSTOM_ROLE_KEYS),
  },
});

/**
 * A reviewer rejected, or its author withdrew, an edit of a custom platform role in Admin Inbox ›
 * System requests, and the role's name and keys before the edit came back. Only a revert that
 * removes keys (or only renames) runs, so the row lists the removed keys; `requestId` names the
 * System request. No step-up of its own: the decision spent the reviewer's (high risk).
 */
export const RoleRevertedAudit = defineAuditAction({
  action: 'identity.role.reverted',
  targetType: 'identity.role',
  actors: ['authenticated'],
  after: {
    scope: auditField.enumOf(ROLE_SCOPES),
    removedKeys: auditField.listOf(auditField.permissionKey(), MAX_CUSTOM_ROLE_KEYS),
    renamed: auditField.boolean(),
    requestId: auditField.id(),
  },
});

/**
 * A reviewer rejected, or its author withdrew, the creation of a custom platform role in Admin
 * Inbox › System requests, and the role was deleted again: only while nobody held it and its keys
 * were those it was created with. Target: the role. The keys it held; `requestId` names the
 * System request. No step-up of its own: the decision spent the reviewer's (high risk).
 */
export const RoleCreationRevertedAudit = defineAuditAction({
  action: 'identity.role.creation-reverted',
  targetType: 'identity.role',
  actors: ['authenticated'],
  before: {
    scope: auditField.enumOf(ROLE_SCOPES),
    removedKeys: auditField.listOf(auditField.permissionKey(), MAX_CUSTOM_ROLE_KEYS),
  },
  after: { requestId: auditField.id() },
});

/**
 * Another admin approved the delete of a custom platform role that waited in Admin Inbox › System
 * requests, and the role, unchanged and still held by nobody, was deleted. The actor is the
 * approving admin. Target: the role. The keys it held; `requestId` names the System request.
 */
export const RoleDeletionApprovedAudit = defineAuditAction({
  action: 'identity.role.deletion-approved',
  targetType: 'identity.role',
  actors: ['authenticated'],
  before: {
    scope: auditField.enumOf(ROLE_SCOPES),
    removedKeys: auditField.listOf(auditField.permissionKey(), MAX_CUSTOM_ROLE_KEYS),
  },
  after: { requestId: auditField.id() },
});

/**
 * The founding rows of a self-registered seller (identity design 5.5; PA 5 row 2, Q1 decided
 * by Ali 2026-10-08): written when the Seller Owner verifies the email, the moment the
 * membership and the assignment take effect, in the unit that records `seller-registered`.
 * The actor is `ANONYMOUS`: the link and the password bind the account, named in
 * `boundSubjectId` (W4a). Each row names `sellerId` and `accountId`, so the founding can be
 * followed from the row alone. Not a grant under R3: the creation of the scope.
 */
export const SellerAccessFounded = defineAuditAction({
  action: 'identity.seller-access.founded',
  targetType: 'identity.seller-access',
  actors: ['anonymous'],
  after: {
    sellerId: auditField.id(),
    accountId: auditField.id(),
    boundSubjectId: auditField.id(),
    state: auditField.enumOf(SELLER_ACCESS_STATES),
    origin: auditField.enumOf(SELLER_ORIGINS),
  },
});

/** The founding membership of the Seller Owner (see {@link SellerAccessFounded}). */
export const SellerMemberAdded = defineAuditAction({
  action: 'identity.seller-member.added',
  targetType: 'identity.seller-access',
  actors: ['anonymous'],
  after: {
    sellerId: auditField.id(),
    accountId: auditField.id(),
    boundSubjectId: auditField.id(),
    roleId: auditField.id(),
    founding: auditField.boolean(),
  },
});

/**
 * A role assigned to an account (identity design 5.3; PA 5 rows 6b, 7, 8a-2, 11). Target: the
 * account. `sellerId` names the seller of a seller-scope assignment and is null for a
 * platform-scope one (an admin's role, slice 7; Mohammad, 6b review 11): build the entry with
 * {@link accountRoleAssigned}, which refuses any other pairing. The founding assignment of a
 * self-registered seller (see {@link SellerAccessFounded}) is the first writer; an admin
 * invitation's acceptance (slice 7b) is the second.
 */
export const AccountRoleAssigned = defineAuditAction({
  action: 'identity.account-role.assigned',
  targetType: 'identity.account',
  actors: ['anonymous'],
  after: {
    sellerId: auditField.optional(auditField.id()),
    accountId: auditField.id(),
    boundSubjectId: auditField.id(),
    roleId: auditField.id(),
    scope: auditField.enumOf(ROLE_SCOPES),
    founding: auditField.boolean(),
  },
});

/** The `after` side of {@link AccountRoleAssigned}. */
export type AccountRoleAssignedAfter = Parameters<typeof AccountRoleAssigned.entry>[1]['after'];

/** An assignment whose `sellerId` does not match its scope: a programming error, never data. */
export class AccountRoleAssignedScopeError extends Error {
  override readonly name = 'AccountRoleAssignedScopeError';
  constructor() {
    super('identity.account-role.assigned: sellerId is required for, and only for, seller scope');
  }
}

/**
 * The only way to build an {@link AccountRoleAssigned} entry: a seller-scope assignment names its
 * seller, a platform-scope one names none (the seller-scope rule of the slice 7 reshape).
 */
export function accountRoleAssigned(
  accountId: Id<'Account'>,
  after: AccountRoleAssignedAfter,
): AuditEntry {
  if ((after.scope === 'seller') !== (after.sellerId !== null)) {
    throw new AccountRoleAssignedScopeError();
  }
  return AccountRoleAssigned.entry(accountId, { after });
}

/** The states a second factor can be in when it is reset (3.6): `none` is no row. */
const FACTOR_STATES = ['pending', 'active'] as const;

/**
 * Another account changed an account's role (identity design 5.5; PA 5 row 8a-2; slice 8a-2 for
 * admins, 11 for Staff). Target: the account. The actor is the signed-in admin who assigned it;
 * `before` and `after` are the role ids, never a role's name (R5).
 *
 * PA 5 names this row `identity.account-role.assigned`, but that action is open to `ANONYMOUS`
 * (the founding rows and an acceptance), and an action open to `ANONYMOUS` must declare a bound
 * subject on every row (W4a); an authenticated change has none. So the change by another account
 * is its own action, named like its event `identity.account-role-changed.v1` (for review).
 */
export const AccountRoleChangedAudit = defineAuditAction({
  action: 'identity.account-role.changed',
  targetType: 'identity.account',
  actors: ['authenticated'],
  before: { roleId: auditField.id() },
  after: {
    roleId: auditField.id(),
    scope: auditField.enumOf(ROLE_SCOPES),
    /** The seller of a seller-scope change (slice 11); absent in platform scope. */
    sellerId: auditField.optional(auditField.id()),
  },
});

/**
 * A reviewer rejected, or its author withdrew, a change of an admin's role in Admin Inbox › System
 * requests, and the role before came back (only a role that confers no key the current one lacks:
 * a revert never widens access). Target: the admin account. `requestId` names the System request.
 */
export const AccountRoleRevertedAudit = defineAuditAction({
  action: 'identity.account-role.reverted',
  targetType: 'identity.account',
  actors: ['authenticated'],
  before: { roleId: auditField.id() },
  after: {
    roleId: auditField.id(),
    scope: auditField.enumOf(ROLE_SCOPES),
    requestId: auditField.id(),
  },
});

/**
 * The Seller Owner removed a member from the team (identity design 2.1, R4; slice 11). Target:
 * the removed account. `before` is the role it held (absent only for a member stored without one); in the same unit its assignment was deleted,
 * every session revoked and its open challenges voided. Ids only.
 */
export const SellerMemberRemovedAudit = defineAuditAction({
  action: 'identity.seller-member.removed',
  targetType: 'identity.account',
  actors: ['authenticated'],
  before: { roleId: auditField.optional(auditField.id()) },
  after: { sellerId: auditField.id() },
});

/**
 * The Seller Owner signed a member out of every device (panel sound phase 3). Target: the member's
 * account. Every session was revoked and every open sign-in voided in the same unit; the member
 * stays on the team. Ids only.
 */
export const SellerMemberSignedOutAudit = defineAuditAction({
  action: 'identity.seller-member.signed-out',
  targetType: 'identity.account',
  actors: ['authenticated'],
  after: { sellerId: auditField.id() },
});

/**
 * The Seller Owner changed one of the shop's two-step rules (seller OTP policy). Target: the
 * seller. The action key and the old and new value; no code, no name (R5). `before.required` is
 * the effective value before the change (the default when no rule was stored).
 */
export const SellerStepUpPolicyChangedAudit = defineAuditAction({
  action: 'identity.seller-step-up-policy.changed',
  targetType: 'identity.seller-access',
  actors: ['authenticated'],
  before: { actionKey: auditField.enumOf(STEP_UP_ACTION_KEYS), required: auditField.boolean() },
  after: { actionKey: auditField.enumOf(STEP_UP_ACTION_KEYS), required: auditField.boolean() },
});

/**
 * A platform admin presented a fresh two-step code for one admin action (issue #491). Target: the
 * admin's own account. The session that now holds the proof and the action it covers; never the
 * code. A wrong code is counted on the account's code counter and is not an audit row.
 */
export const AdminStepUpVerifiedAudit = defineAuditAction({
  action: 'identity.admin-step-up.verified',
  targetType: 'identity.account',
  actors: ['authenticated'],
  after: { sessionId: auditField.id(), actionKey: auditField.enumOf(STEP_UP_ACTION_KEYS) },
});

/**
 * A platform admin presented a wrong two-step code for an admin action (issue #491; Hassan L3).
 * Target: the admin's own account. `cause` is `locked` for the wrong code that reached the
 * account's limit and locked the factor (for sign-in too), `invalid` otherwise. Bounded by that
 * lock-out; a request refused before the code is checked (already locked) writes no row.
 */
export const AdminStepUpRefusedAudit = defineAuditAction({
  action: 'identity.admin-step-up.refused',
  targetType: 'identity.account',
  actors: ['authenticated'],
  after: {
    sessionId: auditField.id(),
    actionKey: auditField.enumOf(STEP_UP_ACTION_KEYS),
    cause: auditField.enumOf(['invalid', 'locked'] as const),
  },
});

/** The account statuses (identity design 3.1), as an audit row names them. */
const ACCOUNT_STATUSES = ['active', 'disabled'] as const;

/** The populations this path disables (3.1): never a seller-side account. */
const DISABLEABLE_POPULATIONS = ['admin', 'customer'] as const;

/**
 * An admin disabled an admin or a customer account (identity design 3.1; PA 5 row 8b). Target:
 * the account. In the same unit every session of the account was revoked and its open challenges
 * voided. State codes only.
 */
export const AccountDisabledAudit = defineAuditAction({
  action: 'identity.account.disabled',
  targetType: 'identity.account',
  actors: ['authenticated'],
  before: { status: auditField.enumOf(ACCOUNT_STATUSES) },
  after: {
    status: auditField.enumOf(ACCOUNT_STATUSES),
    population: auditField.enumOf(DISABLEABLE_POPULATIONS),
  },
});

/** An admin enabled a disabled admin or customer account again (3.1; PA 5 row 8b). */
export const AccountEnabledAudit = defineAuditAction({
  action: 'identity.account.enabled',
  targetType: 'identity.account',
  actors: ['authenticated'],
  before: { status: auditField.enumOf(ACCOUNT_STATUSES) },
  after: {
    status: auditField.enumOf(ACCOUNT_STATUSES),
    population: auditField.enumOf(DISABLEABLE_POPULATIONS),
  },
});

/**
 * A reviewer rejected, or its author withdrew, the enabling of an admin account in Admin Inbox ›
 * System requests, and the account is disabled again: in the same unit every session of the
 * account was revoked and its open challenges voided, as a disable does. Never the other way (a
 * revert never enables an account). Target: the account. `requestId` names the System request.
 */
export const AccountStatusRevertedAudit = defineAuditAction({
  action: 'identity.account-status.reverted',
  targetType: 'identity.account',
  actors: ['authenticated'],
  before: { status: auditField.enumOf(ACCOUNT_STATUSES) },
  after: {
    status: auditField.enumOf(ACCOUNT_STATUSES),
    population: auditField.enumOf(['admin'] as const),
    requestId: auditField.id(),
  },
});

/**
 * An invitation was issued (identity design 3.4, 7.4; PA 5 rows 7 and 8b). Target: the
 * invitation. The first-admin operator routine issues one as `SYSTEM`, its accountability the
 * operator log written before it acts (PA 9.2, Hassan L6), linked by the correlation id; from
 * slice 8b a signed-in admin with `identity.admin-account.invite` issues one as itself, the
 * inviter. Never the invited address (R5).
 */
export const InvitationIssuedAudit = defineAuditAction({
  action: 'identity.invitation.issued',
  targetType: 'identity.invitation',
  actors: ['authenticated', 'system'],
  after: {
    kind: auditField.enumOf(INVITATION_KINDS),
    roleId: auditField.id(),
    // Set only by the operator's second-admin routine, whose invitation names the Market's one
    // admin as inviter although that admin did not act (Hassan, PR #1230 finding 4).
    via: auditField.optional(auditField.enumOf(['operator.second-admin'] as const)),
  },
});

/**
 * A pending invitation was sent again with a new token, the old one void (identity design 3.4;
 * PA 5 row 8b). Target: the invitation.
 */
export const InvitationReissuedAudit = defineAuditAction({
  action: 'identity.invitation.reissued',
  targetType: 'identity.invitation',
  actors: ['authenticated'],
  after: {
    kind: auditField.enumOf(INVITATION_KINDS),
    roleId: auditField.id(),
  },
});

/**
 * A pending invitation was revoked by the inviter's side, or replaced by a new issue for the same
 * address (identity design 3.4; PA 5 row 8b). Target: the invitation. `system` when the
 * operator's first-admin routine replaces a stale first-admin invitation (Mohammad C3 on PR #187).
 */
export const InvitationRevokedAudit = defineAuditAction({
  action: 'identity.invitation.revoked',
  targetType: 'identity.invitation',
  actors: ['authenticated', 'system'],
  after: {
    kind: auditField.enumOf(INVITATION_KINDS),
    roleId: auditField.id(),
  },
});

/**
 * A senior admin's join code issued an agent invitation (ADR-0045 decision 3; agents phase 2 B1,
 * part 3a). Target: the invitation; the agents module audits the code itself. `replaced` when a
 * stale pending agent invitation of the same address was revoked first. Never the address.
 */
export const AgentInvitationIssuedAudit = defineAuditAction({
  action: 'identity.agent-invitation.issued',
  targetType: 'identity.invitation',
  actors: ['authenticated'],
  after: {
    replaced: auditField.boolean(),
  },
});

/**
 * An agent invitation was revoked: with its join code (`revoked`), or by a new issue for the same
 * address (`replaced`). Target: the invitation.
 */
export const AgentInvitationRevokedAudit = defineAuditAction({
  action: 'identity.agent-invitation.revoked',
  targetType: 'identity.invitation',
  actors: ['authenticated'],
  after: {
    cause: auditField.enumOf(['revoked', 'replaced'] as const),
  },
});

/**
 * An agent invitation was accepted at the agent join (ADR-0045 decision 3; agents phase 2 B1,
 * part 3b): the agent account exists, verified, with its active second factor and its active
 * agent access. Target: the invitation. The actor is `ANONYMOUS`, bound to the invitation
 * (`boundSubjectId`); `accountId` is the account created. No role: an agent holds none.
 */
export const AgentInvitationAcceptedAudit = defineAuditAction({
  action: 'identity.agent-invitation.accepted',
  targetType: 'identity.invitation',
  actors: ['anonymous'],
  after: {
    accountId: auditField.id(),
    boundSubjectId: auditField.id(),
  },
});

/**
 * An admin invited someone with a sensitive role (the Platform Administrator, or a role with a
 * protected permission) where area people is reviewed: the invitation is stored held and waits
 * for another admin's approval in Admin Inbox › System requests (owner decision of 18 Nov 2026).
 * No mail was sent. Target: the invitation. `requestId` names the System request.
 */
export const InvitationProposedAudit = defineAuditAction({
  action: 'identity.invitation.proposed',
  targetType: 'identity.invitation',
  actors: ['authenticated'],
  after: {
    kind: auditField.enumOf(INVITATION_KINDS),
    roleId: auditField.id(),
    requestId: auditField.id(),
  },
});

/**
 * Another admin approved a held admin invitation in Admin Inbox › System requests: it is released
 * and its mail goes now. The actor is the approving admin. Target: the invitation. `requestId`
 * names the System request.
 */
export const InvitationApprovedAudit = defineAuditAction({
  action: 'identity.invitation.approved',
  targetType: 'identity.invitation',
  actors: ['authenticated'],
  after: {
    kind: auditField.enumOf(INVITATION_KINDS),
    roleId: auditField.id(),
    requestId: auditField.id(),
  },
});

/**
 * A reviewer rejected, or its author withdrew, an admin invitation in Admin Inbox › System
 * requests while it was still pending, and it was revoked (its link stops working, the address is
 * cleared). Target: the invitation. `requestId` names the System request. An invitation already
 * accepted is undone by disabling its account instead (`identity.account-status.reverted`).
 */
export const InvitationRevertedAudit = defineAuditAction({
  action: 'identity.invitation.reverted',
  targetType: 'identity.invitation',
  actors: ['authenticated'],
  after: {
    kind: auditField.enumOf(INVITATION_KINDS),
    roleId: auditField.id(),
    requestId: auditField.id(),
  },
});

/**
 * An invitation was accepted (identity design 3.4; PA 5 row 7). Target: the invitation. The
 * actor is `ANONYMOUS`: the invitation's token binds the request, so `boundSubjectId` names the
 * invitation (W4a); `accountId` is the account created by it.
 */
export const InvitationAcceptedAudit = defineAuditAction({
  action: 'identity.invitation.accepted',
  targetType: 'identity.invitation',
  actors: ['anonymous'],
  after: {
    kind: auditField.enumOf(INVITATION_KINDS),
    roleId: auditField.id(),
    accountId: auditField.id(),
    boundSubjectId: auditField.id(),
  },
});

/**
 * A second factor became active (identity design 3.4, 3.6; PA 5 row 7): inside an admin
 * invitation's acceptance (`boundSubjectId` = the invitation) or from an enrolment link with the
 * password (`boundSubjectId` = the account). Target: the factor.
 */
export const SecondFactorActivatedAudit = defineAuditAction({
  action: 'identity.second-factor.activated',
  targetType: 'identity.second-factor',
  actors: ['anonymous'],
  after: {
    accountId: auditField.id(),
    boundSubjectId: auditField.id(),
  },
});

/**
 * A new device replaced the admin's factor (identity design 3.6, M13; PA 5 row 7). Target: the
 * factor. The signed-in holder acted.
 */
export const SecondFactorReplacedAudit = defineAuditAction({
  action: 'identity.second-factor.replaced',
  targetType: 'identity.second-factor',
  actors: ['authenticated'],
  after: { accountId: auditField.id() },
});

/** The holder regenerated the recovery codes; the old ones stopped working (3.6; PA 5 row 7). */
export const RecoveryCodesRegeneratedAudit = defineAuditAction({
  action: 'identity.second-factor.recovery-codes-regenerated',
  targetType: 'identity.second-factor',
  actors: ['authenticated'],
  after: { accountId: auditField.id() },
});

/**
 * A second factor was reset to `none` (identity design 3.6, 7.3, 7.4; PA 5 rows 7 and 8b).
 * Target: the removed factor. The operator's break-glass routine resets one as `SYSTEM`, after
 * the operator log (PA 9.2); from slice 8b an admin with
 * `identity.admin-account.reset-second-factor` resets another admin's as itself.
 */
export const SecondFactorResetAudit = defineAuditAction({
  action: 'identity.second-factor.reset',
  targetType: 'identity.second-factor',
  actors: ['authenticated', 'system'],
  before: { state: auditField.enumOf(FACTOR_STATES) },
  after: { accountId: auditField.id() },
});

/**
 * An admin started the reset of a Seller Owner's second factor (identity design 3.7, 7.3; `ux.md`
 * F7 step 4; slice 12). Target: the owner's account. Nothing is removed yet: the owner's link
 * mail (E15) was requested, and the factor stays until the owner confirms. `sellerId` names the
 * seller the owner belongs to; no address, no name, no token.
 */
export const SellerSecondFactorResetRequestedAudit = defineAuditAction({
  action: 'identity.seller-second-factor-reset.requested',
  targetType: 'identity.account',
  actors: ['authenticated'],
  after: { sellerId: auditField.id() },
});

/**
 * The Seller Owner confirmed, with the link of E15, a reset that an admin started (identity design
 * 7.3; slice 12): the factor was removed in the same unit. Target: the removed factor. `ANONYMOUS`:
 * the single-use link, bound to the owner's account, is the credential; the account is named in
 * `after.boundSubjectId`. The admin who started it is on the `requested` row.
 */
export const SellerSecondFactorResetConfirmedAudit = defineAuditAction({
  action: 'identity.seller-second-factor-reset.confirmed',
  targetType: 'identity.second-factor',
  actors: ['anonymous'],
  before: { state: auditField.enumOf(FACTOR_STATES) },
  after: { boundSubjectId: auditField.id() },
});

/**
 * A successful admin sign-in (identity design 10.2; PA 5 row 7): bounded volume, no personal
 * data. Target: the account. `ANONYMOUS`: the password and the factor bound the account, named
 * in `boundSubjectId`; every attempt is also a sign-in record.
 */
export const AdminSessionOpenedAudit = defineAuditAction({
  action: 'identity.admin-session.opened',
  targetType: 'identity.account',
  actors: ['anonymous'],
  after: {
    sessionId: auditField.id(),
    boundSubjectId: auditField.id(),
  },
});

/**
 * A successful agent sign-in (ADR-0045 decisions 4, 5; agents A2): as
 * {@link AdminSessionOpenedAudit}, for the agent population.
 */
export const AgentSessionOpenedAudit = defineAuditAction({
  action: 'identity.agent-session.opened',
  targetType: 'identity.account',
  actors: ['anonymous'],
  after: {
    sessionId: auditField.id(),
    boundSubjectId: auditField.id(),
  },
});

/**
 * The holder signed out every other session of the own account (profile package 4, active
 * sessions). Target: the account; the actor is its holder, on the session that was kept. The
 * count only: never a device or an address (R5).
 */
export const OtherSessionsSignedOutAudit = defineAuditAction({
  action: 'identity.account.other-sessions-signed-out',
  targetType: 'identity.account',
  actors: ['authenticated'],
  after: {
    keptSessionId: auditField.id(),
    revokedSessions: auditField.integer(),
  },
});

/**
 * A customer account was erased for account deletion (CUS-03, customers package 5b): the subject
 * key destroyed and the row deleted. Target: the account id, which stays meaningless afterwards.
 * Written by the system actor of the deletion job; `after.requestId` names the customers deletion
 * request and nothing else is named (R5).
 */
export const AccountErasedAudit = defineAuditAction({
  action: 'identity.account.erased',
  targetType: 'identity.account',
  actors: ['system'],
  // The deletion request that asked for it (an id; no personal data), so the erasure can be traced.
  after: { requestId: auditField.id() },
});

/**
 * Every session of a customer account was ended for account deletion (customers package 5b), before
 * the erasure's last blocker check. Target: the account id. `after` holds the deletion request id
 * and the count: no device, no address (R5). Written by the system actor of the deletion job.
 */
export const AccountSessionsEndedForErasureAudit = defineAuditAction({
  action: 'identity.account.sessions-ended-for-erasure',
  targetType: 'identity.account',
  // The system (the deletion job) or an admin who asked for the deletion (customers package 5c).
  actors: ['system', 'authenticated'],
  after: {
    requestId: auditField.id(),
    revokedSessions: auditField.integer(),
  },
});

/**
 * The decisions on a seller's access (identity design 3.3, 10.1; PA 5 row 9; slice 9). Target: the
 * seller access record. The actor is the admin who decided (AC 11, AC 27). `before` and `after`
 * are state codes; `after.decisionId` names the `AccessDecision`, which holds the reason
 * encrypted under the seller's key: the reason is never in a row (R5, VER-13). `basisId` is the
 * `sellers` submission an approval or a rejection rests on (ADR-0022 decision 4); null in Phase 2.
 */
export const SellerAccessApprovedAudit = defineAuditAction({
  action: 'identity.seller-access.approved',
  targetType: 'identity.seller-access',
  actors: ['authenticated'],
  before: { state: auditField.enumOf(SELLER_ACCESS_STATES) },
  after: {
    state: auditField.enumOf(SELLER_ACCESS_STATES),
    decisionId: auditField.id(),
    basisId: auditField.optional(auditField.id()),
  },
});

/** A pending seller rejected with a reason (see {@link SellerAccessApprovedAudit}). */
export const SellerAccessRejectedAudit = defineAuditAction({
  action: 'identity.seller-access.rejected',
  targetType: 'identity.seller-access',
  actors: ['authenticated'],
  before: { state: auditField.enumOf(SELLER_ACCESS_STATES) },
  after: {
    state: auditField.enumOf(SELLER_ACCESS_STATES),
    decisionId: auditField.id(),
    basisId: auditField.optional(auditField.id()),
  },
});

/**
 * An approved seller suspended with a reason (see {@link SellerAccessApprovedAudit}); in the same
 * unit every session of its accounts was revoked. `revokedSessions` is the count.
 */
export const SellerAccessSuspendedAudit = defineAuditAction({
  action: 'identity.seller-access.suspended',
  targetType: 'identity.seller-access',
  actors: ['authenticated'],
  before: { state: auditField.enumOf(SELLER_ACCESS_STATES) },
  after: {
    state: auditField.enumOf(SELLER_ACCESS_STATES),
    decisionId: auditField.id(),
    revokedSessions: auditField.integer(),
  },
});

/** A suspended seller reinstated (see {@link SellerAccessApprovedAudit}). */
export const SellerAccessReinstatedAudit = defineAuditAction({
  action: 'identity.seller-access.reinstated',
  targetType: 'identity.seller-access',
  actors: ['authenticated'],
  before: { state: auditField.enumOf(SELLER_ACCESS_STATES) },
  after: {
    state: auditField.enumOf(SELLER_ACCESS_STATES),
    decisionId: auditField.id(),
  },
});

/**
 * A rejected seller applied again (identity design 3.3; PA 5 row 9): the Seller Owner, signed in,
 * through `sellers`' "submit again". Target: the seller access record. No decision is written;
 * `reapplyCount` is the count after this one.
 */
export const SellerAccessReappliedAudit = defineAuditAction({
  action: 'identity.seller-access.reapplied',
  targetType: 'identity.seller-access',
  actors: ['authenticated'],
  before: { state: auditField.enumOf(SELLER_ACCESS_STATES) },
  after: {
    state: auditField.enumOf(SELLER_ACCESS_STATES),
    reapplyCount: auditField.integer(),
  },
});

/**
 * An admin allowed a seller past the re-application limit one more application (sellers design
 * R-7). Target: the seller access record. `after.allowanceId` names the allowance, which holds the
 * reason encrypted under the seller's key: the reason is never in a row (R5). `reapplyCount`
 * is how many re-applications it has used.
 */
export const SellerAccessReapplyAllowedAudit = defineAuditAction({
  action: 'identity.seller-access.reapply-allowed',
  targetType: 'identity.seller-access',
  actors: ['authenticated'],
  after: {
    allowanceId: auditField.id(),
    reapplyCount: auditField.integer(),
  },
});

/**
 * A seller that was never approved was erased (sellers design R-9): its accounts and invitations
 * deleted, its key and theirs destroyed. Target: the seller access record, whose id stays
 * meaningless afterwards. Written by the system actor; the state it was in and counts only.
 */
export const SellerAccessErasedAudit = defineAuditAction({
  action: 'identity.seller-access.erased',
  targetType: 'identity.seller-access',
  actors: ['system'],
  before: { state: auditField.enumOf(SELLER_ACCESS_STATES) },
  after: {
    erasedAccounts: auditField.integer(),
    deletedInvitations: auditField.integer(),
  },
});

/**
 * An admin asked to change a customer's sign-in email (customers admin email change). Target: the
 * customer's account. The admin is the row's actor; `stepUpSessionId` is the admin session whose
 * fresh two-step proof was spent in the same unit (Hassan R4, R10). Never an address.
 */
export const AccountEmailChangeRequestedAudit = defineAuditAction({
  action: 'identity.account.email-change-requested',
  targetType: 'identity.account',
  actors: ['authenticated'],
  after: { stepUpSessionId: auditField.id() },
});

/** An admin cancelled a pending email change (as {@link AccountEmailChangeRequestedAudit}). */
export const AccountEmailChangeCancelledAudit = defineAuditAction({
  action: 'identity.account.email-change-cancelled',
  targetType: 'identity.account',
  actors: ['authenticated'],
  after: { stepUpSessionId: auditField.id() },
});

/**
 * The customer confirmed the change with the link mailed to the new address and the account's
 * password: the address was swapped, every session ended (`revokedSessions`) and the account's
 * other links stopped working, in the same unit. Target: the account. `ANONYMOUS`: the link and
 * the password bound the account, named in `boundSubjectId`; the attempt is also a sign-in record
 * (outcome `email-changed`), and a refused one is a sign-in record with its code (Hassan R10).
 * Never an address.
 */
export const AccountEmailChangedAudit = defineAuditAction({
  action: 'identity.account.email-changed',
  targetType: 'identity.account',
  actors: ['anonymous'],
  after: { boundSubjectId: auditField.id(), revokedSessions: auditField.integer() },
});

/** Who a row about an own account is written for: staff and sellers, never a buyer. */
export const AUDITED_POPULATIONS = ['admin', 'seller', 'agent'] as const;
export type AuditedPopulation = (typeof AUDITED_POPULATIONS)[number];

/** The population for the row of an own-account change, or null for a buyer, who has none. */
export const auditedPopulation = (population: string): AuditedPopulation | null =>
  AUDITED_POPULATIONS.find((audited) => audited === population) ?? null;

/**
 * A panel account's password was replaced (Audit log upgrade, PR 4.1). Target: the account. `change`:
 * the signed-in holder did it; `reset`: the mailed link is the credential, so the actor is
 * `ANONYMOUS`. `boundSubjectId` names the account in both (W4a). A buyer's own change has no row: it is
 * in the sign-in records. Never the password, a hash or an address.
 */
export const AccountPasswordChangedAudit = defineAuditAction({
  action: 'identity.account.password-changed',
  targetType: 'identity.account',
  actors: ['authenticated', 'anonymous'],
  after: {
    population: auditField.enumOf(AUDITED_POPULATIONS),
    cause: auditField.enumOf(['change', 'reset'] as const),
    revokedSessions: auditField.integer(),
    boundSubjectId: auditField.id(),
  },
});

/**
 * A panel user changed the own display name (Audit log upgrade, PR 4.1). Target: the account. The
 * name is personal data and never audited (R5). A buyer's own change has no row.
 */
export const AccountRenamedAudit = defineAuditAction({
  action: 'identity.account.renamed',
  targetType: 'identity.account',
  actors: ['authenticated'],
  after: { population: auditField.enumOf(AUDITED_POPULATIONS) },
});

/**
 * An admin changed a customer account's display name from the customer page (customers management
 * phase 2; customers' key `customers.customers.edit`). Target: the account. The name is personal
 * data and never audited: the row says only that it changed and whose account it was.
 */
export const CustomerRenamedByAdminAudit = defineAuditAction({
  action: 'identity.account.renamed-by-admin',
  targetType: 'identity.account',
  actors: ['authenticated'],
  after: { population: auditField.enumOf(['customer'] as const) },
});

/**
 * An admin revealed the full client address of one of a customer's sign-in records (customers
 * management phase 2b; key `identity.customer-sign-in.reveal`). Target: the account. `after`
 * names the record only: never the address (R5). Written in the unit that read the address,
 * before it is answered.
 */
export const CustomerSignInAddressRevealedAudit = defineAuditAction({
  action: 'identity.account.sign-in-address-revealed',
  targetType: 'identity.account',
  actors: ['authenticated'],
  after: { signInId: auditField.id() },
});

/**
 * An admin signed a customer out of every device from the customer page (customers management
 * phase 2b; key `identity.customer-session.end`). Target: the account; `after` is the count.
 */
export const CustomerSessionsEndedByAdminAudit = defineAuditAction({
  action: 'identity.account.sessions-ended-by-admin',
  targetType: 'identity.account',
  actors: ['authenticated'],
  after: { revokedSessions: auditField.integer() },
});

/**
 * An admin sent a customer the password reset mail (customers management phase 2b; key
 * `identity.customer-password-reset.send`). Target: the account; `after` names the link row
 * requested again, never a token or the address.
 */
export const CustomerPasswordResetSentByAdminAudit = defineAuditAction({
  action: 'identity.account.password-reset-sent-by-admin',
  targetType: 'identity.account',
  actors: ['authenticated'],
  after: { linkId: auditField.id() },
});

/**
 * An admin asked to see a Seller Owner's sign-in address in clear on the admin seller page
 * (seller page v2, phase 7, Owner & security tab). Target: the owner's account. Written in the
 * unit that read the address, before it is answered. `sellerId` names the seller; never the
 * address or the name.
 */
export const SellerOwnerEmailRevealedAudit = defineAuditAction({
  action: 'identity.seller-owner.email-revealed',
  targetType: 'identity.account',
  actors: ['authenticated'],
  after: { sellerId: auditField.id() },
});

/**
 * An admin opened a seller's panel to look at it ("Login as Seller", SEL-08, ADR-0088): view only,
 * after a two-step code. Target: the seller. Written in the unit that made the opening, so there is
 * no opening without its row. `reason` is a code of a closed list; never a free text.
 */
export const SellerPanelOpenedAudit = defineAuditAction({
  action: 'identity.seller-panel.opened',
  targetType: 'identity.seller-access',
  actors: ['authenticated'],
  after: {
    actingSessionId: auditField.id(),
    ownerAccountId: auditField.id(),
    reason: auditField.enumOf(SELLER_PANEL_REASONS),
    endsAt: auditField.instant(),
  },
});

/**
 * An opening of a seller's panel ended (ADR-0088): the admin closed it, its time ran out, or what
 * it stood on ended. The actor is whoever or whatever caused the end; `boundSubjectId` is always the
 * admin whose opening it was.
 */
export const SellerPanelClosedAudit = defineAuditAction({
  action: 'identity.seller-panel.closed',
  targetType: 'identity.seller-access',
  actors: ['authenticated', 'system', 'anonymous'],
  after: {
    boundSubjectId: auditField.id(),
    actingSessionId: auditField.id(),
    ownerAccountId: auditField.id(),
    reason: auditField.enumOf(ACTING_ENDED_REASONS),
  },
});

/**
 * An admin looked at a page in a seller's panel (ADR-0088): one row per opening, page and record,
 * the first time. Written before the page is answered; when it cannot be written, nothing is
 * answered. `pageRecordId` is the order, product, offer, payout or certificate; none for a list.
 */
export const SellerPanelViewedAudit = defineAuditAction({
  action: 'identity.seller-panel.viewed',
  targetType: 'identity.seller-access',
  actors: ['authenticated'],
  after: {
    actingSessionId: auditField.id(),
    view: auditField.enumOf(SELLER_PANEL_VIEWS),
    pageRecordId: auditField.optional(auditField.id()),
  },
});

/** Every audited action of identity, for its module's registration. */
export const IDENTITY_AUDIT_ACTIONS: readonly AuditActionDefinition[] = Object.freeze([
  RoleSeeded,
  RoleSeedApplied,
  RoleAdditionsSeeded,
  TeamAccessConfirmedAudit,
  RoleCreatedAudit,
  RoleUpdatedAudit,
  RoleDeletedAudit,
  RoleCreationRevertedAudit,
  RoleDeletionApprovedAudit,
  RoleRevertedAudit,
  SellerAccessFounded,
  SellerMemberAdded,
  AccountRoleAssigned,
  AccountRoleChangedAudit,
  AccountRoleRevertedAudit,
  SellerMemberRemovedAudit,
  SellerMemberSignedOutAudit,
  SellerStepUpPolicyChangedAudit,
  AdminStepUpVerifiedAudit,
  AdminStepUpRefusedAudit,
  AccountDisabledAudit,
  AccountEnabledAudit,
  AccountStatusRevertedAudit,
  InvitationIssuedAudit,
  InvitationReissuedAudit,
  InvitationRevokedAudit,
  InvitationRevertedAudit,
  InvitationProposedAudit,
  AgentInvitationIssuedAudit,
  AgentInvitationRevokedAudit,
  AgentInvitationAcceptedAudit,
  InvitationApprovedAudit,
  InvitationAcceptedAudit,
  SecondFactorActivatedAudit,
  AccountPasswordChangedAudit,
  AccountRenamedAudit,
  SecondFactorReplacedAudit,
  RecoveryCodesRegeneratedAudit,
  SecondFactorResetAudit,
  SellerSecondFactorResetRequestedAudit,
  SellerSecondFactorResetConfirmedAudit,
  SellerOwnerEmailRevealedAudit,
  AdminSessionOpenedAudit,
  AgentSessionOpenedAudit,
  OtherSessionsSignedOutAudit,
  AccountErasedAudit,
  AccountSessionsEndedForErasureAudit,
  AccountEmailChangeRequestedAudit,
  AccountEmailChangeCancelledAudit,
  AccountEmailChangedAudit,
  CustomerRenamedByAdminAudit,
  CustomerSignInAddressRevealedAudit,
  CustomerSessionsEndedByAdminAudit,
  CustomerPasswordResetSentByAdminAudit,
  SellerAccessApprovedAudit,
  SellerAccessRejectedAudit,
  SellerAccessSuspendedAudit,
  SellerAccessReinstatedAudit,
  SellerAccessReappliedAudit,
  SellerAccessReapplyAllowedAudit,
  SellerAccessErasedAudit,
  SellerPanelOpenedAudit,
  SellerPanelClosedAudit,
  SellerPanelViewedAudit,
]);
