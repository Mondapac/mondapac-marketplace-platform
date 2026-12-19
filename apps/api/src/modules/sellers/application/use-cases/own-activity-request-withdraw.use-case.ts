import { Logger } from '@nestjs/common';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SELLERS_BUSINESS_IDENTITY_EDIT } from '../../contracts/permissions';
import {
  withdrawOwnRequest,
  type ChangeRequestFailure,
  type SellerRequestDependencies,
  type SellerRequestView,
} from '../activity-change-requests/change-request-flow';

/**
 * `sellers.own-activity-request-withdraw` (business activities v2 phase 3; ADR-0040 decision 4). The Seller Owner takes back the open change request at the version the page read. Rule
 * `permissions [sellers.business-identity.edit]`, approved sellers only.
 */
export class OwnActivityRequestWithdraw extends UseCase<
  { readonly requestId?: unknown; readonly body?: unknown },
  SellerRequestView,
  ChangeRequestFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.own-activity-request-withdraw',
    rule: { kind: 'permissions', allOf: [SELLERS_BUSINESS_IDENTITY_EDIT.key] },
    whenSellerNotApproved: 'deny',
  };

  readonly #logger = new Logger('OwnActivityRequestWithdraw');

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerRequestDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly requestId?: unknown; readonly body?: unknown },
  ): Promise<Result<SellerRequestView, ChangeRequestFailure>> {
    const result = await withdrawOwnRequest(this.deps, context, input?.requestId, input?.body);
    this.#logger.log({
      msg: 'sellers.own-activity-request-withdraw',
      code: result.ok ? 'withdrawn' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }
}
