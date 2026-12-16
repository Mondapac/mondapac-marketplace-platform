import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { AgentsDependencies } from '../agents-dependencies';
import {
  redeemJoin,
  type JoinFailure,
  type JoinProfileInput,
  type RedeemedJoin,
} from '../join-flow';

/** `agents.redeem-agent-join`: a signed-in agent with no agents row finishes its interrupted join (ADR-0045 decision 3, `POST /agents/me/redeem`): the code reserved for its account, the email HMAC checked, the row redeemed and the agents row written. Rule `agent-self`. */
export class RedeemAgentJoin extends UseCase<JoinProfileInput, RedeemedJoin, JoinFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.redeem-agent-join',
    rule: { kind: 'agent-self' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: JoinProfileInput,
  ): Promise<Result<RedeemedJoin, JoinFailure>> {
    return redeemJoin(this.deps, context, input);
  }
}
