import { Logger } from '@nestjs/common';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SELLERS_BUSINESS_IDENTITY_EDIT } from '../../contracts/permissions';
import {
  createOwnRequest,
  type ChangeRequestFailure,
  type SellerRequestDependencies,
  type SellerRequestView,
} from '../activity-change-requests/change-request-flow';

/**
 * `sellers.own-activity-request-create` (business activities v2 phase 3; ADR-0040 decision 4). The Seller Owner asks for another set of business activities (add, remove or change the main
 * one) with a short note. Rule `permissions [sellers.business-identity.edit]`, approved sellers
 * only. One open request at a time; nothing the seller carries changes until an admin approves.
 */
export class OwnActivityRequestCreate extends UseCase<
  { readonly body?: unknown },
  SellerRequestView,
  ChangeRequestFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.own-activity-request-create',
    rule: { kind: 'permissions', allOf: [SELLERS_BUSINESS_IDENTITY_EDIT.key] },
    whenSellerNotApproved: 'deny',
  };

  readonly #logger = new Logger('OwnActivityRequestCreate');

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerRequestDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly body?: unknown },
  ): Promise<Result<SellerRequestView, ChangeRequestFailure>> {
    const result = await createOwnRequest(this.deps, context, input?.body);
    this.#logger.log({
      msg: 'sellers.own-activity-request-create',
      code: result.ok ? 'created' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }
}
