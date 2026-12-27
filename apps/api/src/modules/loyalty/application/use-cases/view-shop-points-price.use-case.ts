import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LOYALTY_PROGRAM_VIEW } from '../../contracts/permissions';
import { viewShopPointsPrice, type PriceNow, type ShopPointsPriceView } from '../shop-points-flow';
import type { ShopPointsDependencies, ShopPointsFailure } from '../shop-points-dependencies';

export type { PriceNow, ShopPointsFailure, ShopPointsPriceView };

/** `loyalty.view-shop-points-price`: what shops pay for extra points. */
export class ViewShopPointsPrice extends UseCase<void, ShopPointsPriceView, ShopPointsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'loyalty.view-shop-points-price',
    rule: { kind: 'permissions', allOf: [LOYALTY_PROGRAM_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ShopPointsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<ShopPointsPriceView, ShopPointsFailure>> {
    return viewShopPointsPrice(this.deps, context);
  }
}
