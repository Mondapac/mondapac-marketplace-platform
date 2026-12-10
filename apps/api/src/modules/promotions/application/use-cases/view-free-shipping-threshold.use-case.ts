import type { CallContext, Money, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { viewFreeShippingThreshold } from '../free-shipping-flow';
import type { PromotionsFailure } from '../failures';
import type { PromotionsDependencies } from '../promotions-dependencies';

/**
 * `promotions.view-free-shipping-threshold`: the goods amount at which deliveries in a zone are
 * free, for the progress card of the cart and the checkout summary. Null when the quote would not
 * give free delivery there (promotions off, the platform's money not yet allowed, no threshold).
 * Anonymous: it is advertised to every buyer; the system reads it, a page never states it.
 */
export class ViewFreeShippingThreshold extends UseCase<
  { readonly zoneCode: string },
  Money | null,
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
    input: { readonly zoneCode: string },
  ): Promise<Result<Money | null, PromotionsFailure>> {
    return viewFreeShippingThreshold(this.deps, context, input);
  }
}
