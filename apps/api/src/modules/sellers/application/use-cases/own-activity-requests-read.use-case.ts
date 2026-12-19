import { Logger } from '@nestjs/common';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SELLERS_BUSINESS_IDENTITY_EDIT } from '../../contracts/permissions';
import {
  readOwnRequests,
  type ChangeRequestDependencies,
  type ChangeRequestFailure,
  type SellerRequestsView,
} from '../activity-change-requests/change-request-flow';

/**
 * `sellers.own-activity-requests-read` (business activities v2 phase 3; ADR-0040 decision 4). The Seller Owner reads the store's business activities, the open change request and the latest
 * five. Rule `permissions [sellers.business-identity.edit]`, approved sellers only.
 */
export class OwnActivityRequestsRead extends UseCase<
  Readonly<Record<string, never>>,
  SellerRequestsView,
  ChangeRequestFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.own-activity-requests-read',
    rule: { kind: 'permissions', allOf: [SELLERS_BUSINESS_IDENTITY_EDIT.key] },
    whenSellerNotApproved: 'deny',
  };

  readonly #logger = new Logger('OwnActivityRequestsRead');

  constructor(
    gate: UseCaseGate,
    private readonly deps: Pick<
      ChangeRequestDependencies,
      'unitOfWork' | 'activityChangeRequests' | 'businessActivities'
    >,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<SellerRequestsView, ChangeRequestFailure>> {
    const result = await readOwnRequests(this.deps, context);
    this.#logger.log({
      msg: 'sellers.own-activity-requests-read',
      code: result.ok ? 'read' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }
}
