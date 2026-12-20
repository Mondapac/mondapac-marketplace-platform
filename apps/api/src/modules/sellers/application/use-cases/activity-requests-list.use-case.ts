import { Logger } from '@nestjs/common';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SELLERS_BUSINESS_ACTIVITY_VIEW } from '../../contracts/permissions';
import {
  listQueue,
  type ChangeRequestFailure,
  type QueuePage,
  type QueueReadDependencies,
} from '../activity-change-requests/change-request-flow';
export type {
  DecisionAnswer,
  QueueItem,
  QueuePage,
  SellerRequestView,
  SellerRequestsView,
} from '../activity-change-requests/change-request-flow';

/**
 * `sellers.activity-requests-list` (business activities v2 phase 3; ADR-0040 decision 4). The admin Requests queue of business activity changes as a super list (views by status, store
 * name search, activity and date filters, sort, page numbers or Previous and Next). Rule
 * `permissions [sellers.business-activity.view]`, admin population only.
 */
export class ActivityRequestsList extends UseCase<
  Readonly<Record<string, unknown>>,
  QueuePage,
  ChangeRequestFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.activity-requests-list',
    rule: { kind: 'permissions', allOf: [SELLERS_BUSINESS_ACTIVITY_VIEW.key] },
  };

  readonly #logger = new Logger('ActivityRequestsList');

  constructor(
    gate: UseCaseGate,
    private readonly deps: QueueReadDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Readonly<Record<string, unknown>>,
  ): Promise<Result<QueuePage, ChangeRequestFailure>> {
    const result = await listQueue(this.deps, context, input ?? {});
    this.#logger.log({
      msg: 'sellers.activity-requests-list',
      code: result.ok ? 'listed' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }
}
