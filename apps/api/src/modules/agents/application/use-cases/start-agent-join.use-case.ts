import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { AgentsDependencies } from '../agents-dependencies';
import { startJoin, type JoinFailure, type JoinStarted, type StartJoinInput } from '../join-flow';

/** `agents.start-agent-join`: the link token and the join code, checked; the authenticator secret of the join (ADR-0045 decision 3). Rule `anonymous`: the token and the code are the credentials; one answer `agents.code-rejected` for every refusal about them. */
export class StartAgentJoin extends UseCase<StartJoinInput, JoinStarted, JoinFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.start-agent-join',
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
    input: StartJoinInput,
  ): Promise<Result<JoinStarted, JoinFailure>> {
    return startJoin(this.deps, context, input);
  }
}
