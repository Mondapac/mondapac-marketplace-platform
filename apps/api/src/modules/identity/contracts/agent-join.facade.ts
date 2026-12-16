import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type {
  AcceptAgentInvitationFailure,
  AcceptAgentInvitationOutput,
} from '../application/use-cases/accept-agent-invitation.use-case';
import type {
  AgentJoinAccountFailure,
  AgentJoinAccountOutput,
} from '../application/use-cases/agent-join-account.use-case';
import type {
  FindAgentJoinInvitationFailure,
  FindAgentJoinInvitationOutput,
} from '../application/use-cases/find-agent-join-invitation.use-case';
import type {
  StartAgentInvitationAcceptanceFailure,
  StartAgentInvitationAcceptanceOutput,
} from '../application/use-cases/start-agent-invitation-acceptance.use-case';

export type {
  AcceptAgentInvitationFailure,
  AcceptAgentInvitationOutput,
  AgentJoinAccountFailure,
  AgentJoinAccountOutput,
  FindAgentJoinInvitationFailure,
  FindAgentJoinInvitationOutput,
  StartAgentInvitationAcceptanceFailure,
  StartAgentInvitationAcceptanceOutput,
};

/**
 * What the agents module asks of identity at the agent join (ADR-0045 decision 3; agents phase 2
 * B1, part 3b). The join route is the agents module's: it checks the join code of the invitation,
 * reserves the code row for a new account id, then asks identity to open that account. Every
 * method carries the caller's `CallContext` unchanged and goes through identity's gate: the three
 * join steps are `anonymous` (the invitation's token is the credential, read only as an agent
 * invitation), `ownAccount` is `agent-self`. The agents module reaches `identity.agent_access`
 * only through `accept`, never through the writer itself (Hassan, PR #1886).
 */
export interface AgentJoinFacade {
  /** The pending agent invitation of a link token (its id only). Counted on `sign-in.origin`. */
  findInvitation(
    context: CallContext,
    input: { readonly token: string; readonly origin: string },
  ): Promise<Result<FindAgentJoinInvitationOutput, FindAgentJoinInvitationFailure | AccessDenied>>;

  /** The name and password checked, and a new authenticator secret with its tag; nothing stored. */
  startAcceptance(
    context: CallContext,
    input: {
      readonly token: string;
      readonly displayName: string;
      readonly password: string;
      readonly origin: string;
    },
  ): Promise<
    Result<
      StartAgentInvitationAcceptanceOutput,
      StartAgentInvitationAcceptanceFailure | AccessDenied
    >
  >;

  /**
   * Accepts the invitation: the agent account with the given id, verified, with its active second
   * factor and active agent access. Ten recovery codes, shown once.
   */
  accept(
    context: CallContext,
    input: {
      readonly token: string;
      readonly accountId: Id<'Account'>;
      readonly displayName: string;
      readonly password: string;
      readonly secret: string;
      readonly tag: string;
      readonly expiresAt: string;
      readonly code: string;
      readonly origin: string;
    },
  ): Promise<Result<AcceptAgentInvitationOutput, AcceptAgentInvitationFailure | AccessDenied>>;

  /** The signed-in agent's own account: id, normalised address and name (`agent-self`). */
  ownAccount(
    context: CallContext,
  ): Promise<Result<AgentJoinAccountOutput, AgentJoinAccountFailure | AccessDenied>>;
}

/** Nest token of the {@link AgentJoinFacade}. */
export const IDENTITY_AGENT_JOIN = Symbol('IDENTITY_AGENT_JOIN');
