import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { SiteOfferStanding } from '../../contracts/promotions.facade';
import type { PromotionsFailure } from '../failures';
import { describeSiteOffers } from '../offer-flow';
import type { PromotionsDependencies } from '../promotions-dependencies';

/**
 * `promotions.describe-site-offers`: the offers buyer-site slides follow (slider PR 1.5), with
 * whether each can be used now and, if not, why. Never a budget, a code or a seller. Anonymous:
 * the page a visitor reads asks it; the offer's name is for the panel only and the storefront
 * never sends it to a buyer.
 */
export class DescribeSiteOffers extends UseCase<
  { readonly refs?: unknown; readonly includeTest?: boolean },
  ReadonlyMap<string, SiteOfferStanding>,
  PromotionsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.describe-site-offers',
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
    input: { readonly refs?: unknown; readonly includeTest?: boolean },
  ) {
    return describeSiteOffers(this.deps, context, input);
  }
}
