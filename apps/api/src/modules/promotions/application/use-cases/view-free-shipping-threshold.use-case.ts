import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { FreeDeliveryTerms } from '../../contracts/promotions.facade';
import { viewFreeShippingThreshold } from '../free-shipping-flow';
import type { PromotionsFailure } from '../failures';
import type { PromotionsDependencies } from '../promotions-dependencies';

type Ask = { readonly zoneCode: string; readonly sellerIds?: readonly Id<'Seller'>[] };

/**
 * `promotions.view-free-shipping-threshold`: how free delivery is earned in a zone (the whole-cart
 * amount, or each named seller's amount in the per-seller mode), for the progress card of the cart
 * and the checkout summary. Null when the quote would not give free delivery there (promotions off,
 * the platform's money not yet allowed, no threshold). Anonymous: it is advertised to every buyer;
 * the system reads it, a page never states it.
 */
export class ViewFreeShippingThreshold extends UseCase<
  Ask,
  FreeDeliveryTerms | null,
  PromotionsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.view-free-shipping-threshold',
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
    input: Ask,
  ): Promise<Result<FreeDeliveryTerms | null, PromotionsFailure>> {
    return viewFreeShippingThreshold(this.deps, context, input);
  }
}
