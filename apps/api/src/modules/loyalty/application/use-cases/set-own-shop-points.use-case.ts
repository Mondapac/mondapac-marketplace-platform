import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LOYALTY_OWN_SHOP_POINTS_MANAGE } from '../../contracts/permissions';
import type { ShopPointsTerms } from '../../domain/shop-points';
import { setOwnShopPoints } from '../shop-points-flow';
import type { ShopPointsDependencies, ShopPointsFailure } from '../shop-points-dependencies';

export type { ShopPointsTerms };

type Input = Parameters<typeof setOwnShopPoints>[2];

/** `loyalty.set-own-shop-points`: what the own shop gives from now on. Audited. */
export class SetOwnShopPoints extends UseCase<Input, ShopPointsTerms, ShopPointsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'loyalty.set-own-shop-points',
    rule: { kind: 'permissions', allOf: [LOYALTY_OWN_SHOP_POINTS_MANAGE.key] },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ShopPointsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: Input,
  ): Promise<Result<ShopPointsTerms, ShopPointsFailure>> {
    return setOwnShopPoints(this.deps, context, input);
  }
}
