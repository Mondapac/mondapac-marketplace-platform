import { Logger } from '@nestjs/common';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SELLERS_BUSINESS_ACTIVITY_VIEW } from '../../contracts/permissions';
import {
  countOpen,
  type ChangeRequestFailure,
  type QueueReadDependencies,
} from '../activity-change-requests/change-request-flow';

/**
 * `sellers.activity-requests-count` (business activities v2 phase 3; ADR-0040 decision 4). How many change requests wait in the Market, for the header button Requests (n) and the Needs
 * action card. Rule `permissions [sellers.business-activity.view]`, admin population only.
 */
export class ActivityRequestsCount extends UseCase<
  Readonly<Record<string, never>>,
  { readonly open: number },
  ChangeRequestFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.activity-requests-count',
    rule: { kind: 'permissions', allOf: [SELLERS_BUSINESS_ACTIVITY_VIEW.key] },
  };

  readonly #logger = new Logger('ActivityRequestsCount');

  constructor(
    gate: UseCaseGate,
    private readonly deps: Pick<QueueReadDependencies, 'unitOfWork' | 'activityChangeRequests'>,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<{ readonly open: number }, ChangeRequestFailure>> {
    const result = await countOpen(this.deps, context);
    this.#logger.log({
      msg: 'sellers.activity-requests-count',
      code: result.ok ? 'counted' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }
}
