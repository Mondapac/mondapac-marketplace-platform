import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  describeActorOf,
  type ActorSummary,
  type DescribeActorDependencies,
  type DescribeActorFailure,
} from './describe-actor.use-case';

/**
 * The fields an agent may see of its own summary (ADR-0045 decision 6): no role, no permission
 * keys, no seller, no storefront look. The use case returns only these, so no caller can pass on
 * more.
 */
export type AgentSummary = Pick<
  ActorSummary,
  | 'accountId'
  | 'population'
  | 'secondFactorActive'
  | 'lastSignInAt'
  | 'email'
  | 'displayName'
  | 'timezone'
  | 'locale'
  | 'marketTimezone'
  | 'session'
>;

/**
 * The signed-in agent's own summary (ADR-0045 decision 6; agents A2): what {@link DescribeActor}
 * reads, under the rule `agent-self`, narrowed to {@link AgentSummary}.
 */
export class DescribeAgent extends UseCase<
  Record<string, never>,
  AgentSummary,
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
  ): Promise<Result<AgentSummary, DescribeActorFailure>> {
    if (context.actor.kind !== 'authenticated' || context.actor.population !== 'agent') {
      return err({ code: 'access.denied' });
    }
    const described = await describeActorOf(this.deps, context);
    if (!described.ok) return described;
    const summary = described.value;
    return ok({
      accountId: summary.accountId,
      population: summary.population,
      secondFactorActive: summary.secondFactorActive,
      lastSignInAt: summary.lastSignInAt,
      email: summary.email,
      displayName: summary.displayName,
      timezone: summary.timezone,
      locale: summary.locale,
      marketTimezone: summary.marketTimezone,
      session: summary.session,
    });
  }
}
