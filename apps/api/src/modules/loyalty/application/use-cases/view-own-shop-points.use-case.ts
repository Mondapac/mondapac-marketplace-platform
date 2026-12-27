import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LOYALTY_OWN_SHOP_POINTS_MANAGE } from '../../contracts/permissions';
import { viewOwnShopPoints, type OwnShopPoints } from '../shop-points-flow';
import type { ShopPointsDependencies, ShopPointsFailure } from '../shop-points-dependencies';

export type { OwnShopPoints };

/** `loyalty.view-own-shop-points`: the extra points the own shop gives, and their cost. */
export class ViewOwnShopPoints extends UseCase<void, OwnShopPoints, ShopPointsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'loyalty.view-own-shop-points',
    rule: { kind: 'permissions', allOf: [LOYALTY_OWN_SHOP_POINTS_MANAGE.key] },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ShopPointsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<OwnShopPoints, ShopPointsFailure>> {
    return viewOwnShopPoints(this.deps, context);
  }
}
