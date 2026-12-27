import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LOYALTY_PROGRAM_PUBLISH } from '../../contracts/permissions';
import { setShopPointsPrice, type PriceNow } from '../shop-points-flow';
import type { ShopPointsDependencies, ShopPointsFailure } from '../shop-points-dependencies';

export type { PriceNow };

type Input = { readonly pricePer100Minor?: unknown; readonly expectedVersion?: unknown };

/** `loyalty.set-shop-points-price`: a new price of extra points for shops. Audited. */
export class SetShopPointsPrice extends UseCase<Input, PriceNow, ShopPointsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'loyalty.set-shop-points-price',
    rule: { kind: 'permissions', allOf: [LOYALTY_PROGRAM_PUBLISH.key] },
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
  ): Promise<Result<PriceNow, ShopPointsFailure>> {
    return setShopPointsPrice(this.deps, context, input);
  }
}
