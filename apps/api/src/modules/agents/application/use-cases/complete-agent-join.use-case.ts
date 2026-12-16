import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { AgentsDependencies } from '../agents-dependencies';
import {
  completeJoin,
  type CompleteJoinInput,
  type JoinCompleted,
  type JoinFailure,
} from '../join-flow';

/** `agents.complete-agent-join`: the join code checked again and reserved, the agent account opened by identity, the code redeemed and the agents row written (ADR-0045 decisions 3, 4 and 8). Rule `anonymous`: the token and the code are the credentials. */
export class CompleteAgentJoin extends UseCase<CompleteJoinInput, JoinCompleted, JoinFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.complete-agent-join',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: CompleteJoinInput,
  ): Promise<Result<JoinCompleted, JoinFailure>> {
    return completeJoin(this.deps, context, input);
  }
}
