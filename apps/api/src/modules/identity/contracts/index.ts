// Public contracts of the identity module (ADR-0008): event types, the permission catalogue
// (identity design 5.3; slice 8a-1) and the facade interface.
// Other modules may import only what this file exports, through ../index.ts. Event
// definitions are declared in domain/events/ and re-exported here (ADR-0006 decision 6), as are
// the audited actions of domain/audit/ (docs/design/domain/platform-audit.md 3.2).
export {
  AccountDisabled,
  AccountDisplayNameChanged,
  // Consumed by customers' read model and timeline (admin email change).
  AccountEmailChanged,
  AccountEmailChangeRequested,
  AccountEmailVerified,
  AccountEnabled,
  CustomerAccountRegistered,
  IDENTITY_EVENTS,
  SellerAccessApproved,
  // Consumed by notifications' seller notices (package 4) and by search's index (P-D).
  SellerAccessReinstated,
  // Consumed by search's index: a suspended seller's Offers leave it (P-D).
  SellerAccessSuspended,
  SellerRegistered,
} from '../domain/events';
export { IDENTITY_AUDIT_ACTIONS } from '../domain/audit';
export * from './permissions';
export { IDENTITY_CUSTOMER_LANGUAGE_COUNT } from './customer-language-count';
// Agents phase 2 B1, part 3a: the agent invitation of a join code.
export {
  IDENTITY_AGENT_INVITATIONS,
  normalisedEmailAddress,
  type AgentInvitationLifetimeFailure,
  type AgentInvitationsFacade,
  type IssueAgentInvitationFailure,
  type IssueAgentInvitationOutput,
  type RevokeAgentInvitationFailure,
} from './agent-invitations.facade';
// Agents phase 2 B1, part 3b: the agent join.
export {
  IDENTITY_AGENT_JOIN,
  type AcceptAgentInvitationFailure,
  type AcceptAgentInvitationOutput,
  type AgentJoinAccountFailure,
  type AgentJoinAccountOutput,
  type AgentJoinFacade,
  type FindAgentJoinInvitationFailure,
  type FindAgentJoinInvitationOutput,
  type StartAgentInvitationAcceptanceFailure,
  type StartAgentInvitationAcceptanceOutput,
} from './agent-join.facade';
export { IDENTITY_STEP_UP_ACTIONS, STEP_UP_PROOF_MINUTES, type StepUpFailure } from './step-up';
export {
  IDENTITY_FACADE,
  type ActorDescription,
  type ChangeActorLabel,
  type ConfirmSecondFactorFailure,
  type ContactEmailTarget,
  type CustomerAccountOfFailure,
  type CustomerAccountRef,
  type CustomerAccountSummary,
  type CustomerDirectoryRecord,
  type CustomerEmailChangeCancelFailure,
  type CustomerEmailChangeFailure,
  type CustomerPendingEmailChange,
  type CustomerShortName,
  type IdentityFacade,
  type IdentityValidationFailed,
  type SellerMembershipSummary,
  // Customers management phase 2b: the customer page's security section.
  CUSTOMER_SIGN_IN_RESULTS,
  type AdminPasswordResetFailure,
  type CustomerSecurityFailure,
  type CustomerSessionFact,
  type CustomerSessionsView,
  type CustomerSignInFact,
  type CustomerSignInResult,
  type CustomerSignInsPage,
  type CustomerSignInsRequest,
} from './identity.facade';
export { changeActorSourceOf, changeTrailProvider } from './change-actor-source';
