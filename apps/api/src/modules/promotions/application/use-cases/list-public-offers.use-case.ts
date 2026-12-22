import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { PublicOffer } from '../../contracts/promotions.facade';
import type { PromotionsFailure } from '../failures';
import { listPublicOffers } from '../offer-flow';
import type { PromotionsDependencies } from '../promotions-dependencies';

/**
 * `promotions.list-public-offers`: the live automatic offers a buyer may be told about, for the
 * whole Market or those that can apply to one store (buyer assistant stage 4, `list_offers`).
 * The platform's plain discounts that need no code only; never a code, a budget, a funding split
 * or a seller's own promotion. Anonymous: a guest may ask the assistant.
 */
export class ListPublicOffers extends UseCase<
  { readonly sellerId?: unknown },
  readonly PublicOffer[],
  PromotionsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.list-public-offers',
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
    input: { readonly sellerId?: unknown },
  ): Promise<Result<readonly PublicOffer[], PromotionsFailure>> {
    return listPublicOffers(this.deps, context, input);
  }
}
