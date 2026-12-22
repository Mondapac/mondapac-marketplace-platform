import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { StoreOffer } from '../../contracts/promotions.facade';
import type { PromotionsFailure } from '../failures';
import type { PromotionsDependencies } from '../promotions-dependencies';
import { listStoreOffers } from '../store-offers-flow';

/**
 * `promotions.list-store-offers`: which stores have an automatic discount of their own that any
 * buyer gets now, for the "Has offers now" filter of the buyer site's store list (storefront sellers
 * page, phase 3). Anonymous: seller ids and the products aimed at, never a promotion, a reward, a
 * code, a budget or a funding split.
 */
export class ListStoreOffers extends UseCase<
  Record<string, never>,
  readonly StoreOffer[],
  PromotionsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.list-store-offers',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
  ): Promise<Result<readonly StoreOffer[], PromotionsFailure>> {
    return listStoreOffers(this.deps, context);
  }
}
