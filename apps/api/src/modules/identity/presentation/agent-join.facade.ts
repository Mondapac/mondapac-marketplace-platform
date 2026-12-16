import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { AcceptAgentInvitation } from '../application/use-cases/accept-agent-invitation.use-case';
import type { AgentJoinAccount } from '../application/use-cases/agent-join-account.use-case';
import type { FindAgentJoinInvitation } from '../application/use-cases/find-agent-join-invitation.use-case';
import type { StartAgentInvitationAcceptance } from '../application/use-cases/start-agent-invitation-acceptance.use-case';
import type {
  AcceptAgentInvitationFailure,
  AcceptAgentInvitationOutput,
  AgentJoinAccountFailure,
  AgentJoinAccountOutput,
  AgentJoinFacade,
  FindAgentJoinInvitationFailure,
  FindAgentJoinInvitationOutput,
  StartAgentInvitationAcceptanceFailure,
  StartAgentInvitationAcceptanceOutput,
} from '../contracts/agent-join.facade';

/** {@link AgentJoinFacade} over identity's use cases: each call goes through the gate. */
export class AgentJoinFacadeImplementation implements AgentJoinFacade {
  constructor(
    private readonly useCases: {
      readonly find: FindAgentJoinInvitation;
      readonly start: StartAgentInvitationAcceptance;
      readonly accept: AcceptAgentInvitation;
      readonly ownAccount: AgentJoinAccount;
    },
  ) {}

  findInvitation(
    context: CallContext,
    input: { readonly token: string; readonly origin: string },
  ): Promise<Result<FindAgentJoinInvitationOutput, FindAgentJoinInvitationFailure | AccessDenied>> {
    return this.useCases.find.execute(context, input);
  }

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
  > {
    return this.useCases.start.execute(context, input);
  }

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
  ): Promise<Result<AcceptAgentInvitationOutput, AcceptAgentInvitationFailure | AccessDenied>> {
    return this.useCases.accept.execute(context, input);
  }

  ownAccount(
    context: CallContext,
  ): Promise<Result<AgentJoinAccountOutput, AgentJoinAccountFailure | AccessDenied>> {
    return this.useCases.ownAccount.execute(context, {});
  }
}
