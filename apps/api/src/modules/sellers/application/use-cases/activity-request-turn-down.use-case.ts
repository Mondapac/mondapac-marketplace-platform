import { Logger } from '@nestjs/common';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SELLERS_BUSINESS_ACTIVITY_MANAGE } from '../../contracts/permissions';
import {
  turnDownRequest,
  type ChangeRequestDependencies,
  type ChangeRequestFailure,
  type DecisionAnswer,
} from '../activity-change-requests/change-request-flow';

/**
 * `sellers.activity-request-turn-down` (business activities v2 phase 3; ADR-0040 decision 4). An admin turns an open change request down with a reason of 1 to 300 characters, which the
 * seller reads. Rule `permissions [sellers.business-activity.manage]` (protected).
 */
export class ActivityRequestTurnDown extends UseCase<
  { readonly requestId?: unknown; readonly body?: unknown },
  DecisionAnswer,
  ChangeRequestFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.activity-request-turn-down',
    rule: { kind: 'permissions', allOf: [SELLERS_BUSINESS_ACTIVITY_MANAGE.key] },
  };

  readonly #logger = new Logger('ActivityRequestTurnDown');

  constructor(
    gate: UseCaseGate,
    private readonly deps: ChangeRequestDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly requestId?: unknown; readonly body?: unknown },
  ): Promise<Result<DecisionAnswer, ChangeRequestFailure>> {
    const result = await turnDownRequest(this.deps, context, input?.requestId, input?.body);
    this.#logger.log({
      msg: 'sellers.activity-request-turn-down',
      code: result.ok ? 'turned-down' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }
}
