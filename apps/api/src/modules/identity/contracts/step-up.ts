import type { AccessDenied, StepUpActionDeclaration } from '../../../platform/authz';

/** How long a fresh code covers its one action (seller OTP policy). */
export const STEP_UP_PROOF_MINUTES = 5;

/** Inviting an admin (`POST identity/admin/invitations`, `InviteAdmin`). */
export const ADMIN_INVITE_STEP_UP = 'identity.admin-team.invite';
/** Changing an admin's role (`POST identity/admin/accounts/:id/role`, `AssignAdminRole`). */
export const ADMIN_CHANGE_ROLE_STEP_UP = 'identity.admin-team.change-role';
/** Enabling a disabled admin again (`POST .../accounts/:id/enable`, `EnableAdminAccount`). */
export const ADMIN_ENABLE_STEP_UP = 'identity.admin-team.enable';
/** Resetting another admin's second factor (`ResetOtherAdminSecondFactor`). */
export const ADMIN_RESET_SECOND_FACTOR_STEP_UP = 'identity.admin-team.reset-second-factor';
/** Creating, editing or deleting a platform role (`Create/Edit/DeletePlatformRole`). */
export const PLATFORM_ROLES_CHANGE_STEP_UP = 'identity.platform-roles.change';

/** Opening a seller's panel (`POST .../sellers/:id/panel`, `OpenSellerPanel`); subject: the seller. */
export const SELLER_PANEL_OPEN_STEP_UP = 'identity.seller-panel.open';

/**
 * The step-up actions identity owns (seller OTP policy proposal, 2026-10-16). Other modules
 * declare their own the same way and register them in their module file. `locked` rows are the
 * platform floor: a seller cannot turn them off.
 *
 * Enforcement: `identity.team.*` keys by `@RequiresStepUp` on the seller team routes;
 * `identity.second-factor.manage` inside the second-factor remove and recovery-codes use cases,
 * which already spend a code in the request itself. The `identity.admin-team.*` and
 * `identity.platform-roles.change` keys are admin actions (issue #491; ops test, 29 Nov 2026):
 * guarded by `@RequiresStepUp` on the admin team and role routes and spent once by the use case
 * in the unit of its change (`AdminStepUpConsumer`).
 */
export const IDENTITY_STEP_UP_ACTIONS: readonly StepUpActionDeclaration[] = [
  { key: 'identity.second-factor.manage', defaultRequired: true, locked: true },
  { key: 'identity.team.change-role', defaultRequired: true, locked: true },
  { key: 'identity.team.invite-remove', defaultRequired: true, locked: false },
  { key: ADMIN_INVITE_STEP_UP, defaultRequired: true, locked: true, audience: 'admin' },
  { key: ADMIN_CHANGE_ROLE_STEP_UP, defaultRequired: true, locked: true, audience: 'admin' },
  { key: ADMIN_ENABLE_STEP_UP, defaultRequired: true, locked: true, audience: 'admin' },
  {
    key: ADMIN_RESET_SECOND_FACTOR_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
  },
  {
    key: SELLER_PANEL_OPEN_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
    subjectBound: true,
  },
  { key: PLATFORM_ROLES_CHANGE_STEP_UP, defaultRequired: true, locked: true, audience: 'admin' },
];

/** Why {@link IdentityFacade.requireStepUp} did not let the action through. */
export type StepUpFailure =
  /** The action needs a fresh code: verify one for this action, then repeat the request. */
  | { readonly code: 'second-factor.required'; readonly actionKey: string }
  /** The action needs a code but the member has no two-step set up yet: set it up first. */
  | { readonly code: 'second-factor.enrolment-required'; readonly actionKey: string }
  | AccessDenied
  | { readonly code: 'access.unavailable' };
