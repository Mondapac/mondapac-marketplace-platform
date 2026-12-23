import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_POPUP_EDIT } from '../../../storefront';
import type { SiteOfferPage } from '../../contracts/promotions.facade';
import type { PromotionsFailure } from '../failures';
import { listAdvertisableOffers } from '../offer-flow';
import type { PromotionsDependencies } from '../promotions-dependencies';

/**
 * `promotions.list-advertisable-offers`: the platform promotions the popup editor may link (popup
 * upgrade PR 2.2). The popup's own edit key, not a promotions one: its writer sees only the names
 * and public facts of offers that may be advertised, never a code, a budget or a seller's own.
 */
export class ListAdvertisableOffers extends UseCase<
  { readonly text?: unknown },
  SiteOfferPage,
  PromotionsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.list-advertisable-offers',
    rule: { kind: 'permissions', allOf: [STOREFRONT_POPUP_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly text?: unknown }) {
    return listAdvertisableOffers(this.deps, context, input);
  }
}
