import { err } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  describeActorOf,
  type ActorSummary,
  type DescribeActorDependencies,
  type DescribeActorFailure,
} from './describe-actor.use-case';

/**
 * The signed-in agent's own summary (ADR-0045 decision 6; agents A2): what {@link DescribeActor}
 * reads, under the rule `agent-self`. An agent holds no role and no keys; the controller answers
 * only the fields an agent may see.
 */
export class DescribeAgent extends UseCase<
  Record<string, never>,
  ActorSummary,
  DescribeActorFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.describe-agent',
    rule: { kind: 'agent-self' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DescribeActorDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<ActorSummary, DescribeActorFailure>> {
    if (context.actor.kind !== 'authenticated' || context.actor.population !== 'agent') {
      return err({ code: 'access.denied' });
    }
    return describeActorOf(this.deps, context);
  }
}
