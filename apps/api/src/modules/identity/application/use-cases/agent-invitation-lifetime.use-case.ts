import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  AGENT_INVITATION_RULE,
  issuingAdmin,
  type AgentInvitationDependencies,
} from '../agents/agent-invitation-access';

export type AgentInvitationLifetimeFailure =
  | { readonly code: 'access.denied' }
  /** The Market configures no agent invitation lifetime: no agent can be invited there. */
  | { readonly code: 'access.unavailable' };

/**
 * How long an agent invitation of the Market lasts, in minutes (Market config
 * `identity.invitations.lifetimeMinutes.agent`): the agents module keeps a join code's expiry
 * within it (data design 2.1: a code never outlives its invitation). Rule `permissions
 * [agents.codes.issue]`. Reads configuration only.
 */
export class AgentInvitationLifetime extends UseCase<
  Record<string, never>,
  number,
  AgentInvitationLifetimeFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.agent-invitation-lifetime',
    rule: AGENT_INVITATION_RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: Pick<AgentInvitationDependencies, 'policy'>,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<number, AgentInvitationLifetimeFailure>> {
    if (issuingAdmin(context) === null) return Promise.resolve(err({ code: 'access.denied' }));
    const minutes = this.deps.policy.invitationLifetimeMinutes(context.market, 'agent');
    return Promise.resolve(minutes === null ? err({ code: 'access.unavailable' }) : ok(minutes));
  }
}
