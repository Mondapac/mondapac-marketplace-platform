import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_OWN_PROMOTION_MANAGE } from '../../contracts/permissions';
import type { PromotionsFailure } from '../failures';
import { ownFormOptions, type OwnPromotionFormOptions } from '../own-promotion-flow';
import type { PromotionsDependencies } from '../promotions-dependencies';

/** `promotions.view-own-promotion-form-options`: the Market's limits and the seller's own standing, for its form. */
export class ViewOwnPromotionFormOptions extends UseCase<
  Record<string, never>,
  OwnPromotionFormOptions,
  PromotionsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.view-own-promotion-form-options',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_OWN_PROMOTION_MANAGE.key] },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
  ): Promise<Result<OwnPromotionFormOptions, PromotionsFailure>> {
    return ownFormOptions(this.deps, context);
  }
}

export type { OwnPromotionFormOptions } from '../own-promotion-flow';
