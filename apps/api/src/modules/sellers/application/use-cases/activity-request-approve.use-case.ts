import { Logger } from '@nestjs/common';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SELLERS_BUSINESS_ACTIVITY_MANAGE } from '../../contracts/permissions';
import {
  approveRequest,
  type ChangeRequestDependencies,
  type ChangeRequestFailure,
  type DecisionAnswer,
} from '../activity-change-requests/change-request-flow';

/**
 * `sellers.activity-request-approve` (business activities v2 phase 3; ADR-0040 decision 4). An admin approves an open change request: the seller then carries the requested set (the admin
 * change, with a change-log row and audit, in the same unit). Rule `permissions
 * [sellers.business-activity.manage]` (protected); the route asks for a fresh two-step code.
 */
export class ActivityRequestApprove extends UseCase<
  { readonly requestId?: unknown; readonly body?: unknown },
  DecisionAnswer,
  ChangeRequestFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.activity-request-approve',
    rule: { kind: 'permissions', allOf: [SELLERS_BUSINESS_ACTIVITY_MANAGE.key] },
  };

  readonly #logger = new Logger('ActivityRequestApprove');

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
    const result = await approveRequest(this.deps, context, input?.requestId, input?.body);
    this.#logger.log({
      msg: 'sellers.activity-request-approve',
      code: result.ok ? 'approved' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }
}
