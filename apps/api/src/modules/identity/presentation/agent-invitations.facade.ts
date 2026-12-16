import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { AgentInvitationLifetime } from '../application/use-cases/agent-invitation-lifetime.use-case';
import type { IssueAgentInvitation } from '../application/use-cases/issue-agent-invitation.use-case';
import type { RevokeAgentInvitation } from '../application/use-cases/revoke-agent-invitation.use-case';
import type {
  AgentInvitationLifetimeFailure,
  AgentInvitationsFacade,
  IssueAgentInvitationFailure,
  IssueAgentInvitationOutput,
  RevokeAgentInvitationFailure,
} from '../contracts/agent-invitations.facade';

/** {@link AgentInvitationsFacade} over identity's use cases: each call goes through the gate. */
export class AgentInvitationsFacadeImplementation implements AgentInvitationsFacade {
  constructor(
    private readonly useCases: {
      readonly lifetime: AgentInvitationLifetime;
      readonly issueInvitation: IssueAgentInvitation;
      readonly revokeInvitation: RevokeAgentInvitation;
    },
  ) {}

  invitationLifetimeMinutes(
    context: CallContext,
  ): Promise<Result<number, AgentInvitationLifetimeFailure | AccessDenied>> {
    return this.useCases.lifetime.execute(context, {});
  }

  issue(
    context: CallContext,
    input: {
      readonly invitationId: Id<'Invitation'>;
      readonly email: string;
      readonly origin: string;
    },
  ): Promise<Result<IssueAgentInvitationOutput, IssueAgentInvitationFailure | AccessDenied>> {
    return this.useCases.issueInvitation.execute(context, input);
  }

  async revoke(
    context: CallContext,
    invitationId: Id<'Invitation'>,
  ): Promise<Result<void, RevokeAgentInvitationFailure | AccessDenied>> {
    const result = await this.useCases.revokeInvitation.execute(context, { invitationId });
    return result.ok ? ok(undefined) : err(result.error);
  }
}
