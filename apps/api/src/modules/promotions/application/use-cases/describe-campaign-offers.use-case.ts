import type { CallContext, Id } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_PROMOTION_MANAGE } from '../../contracts/permissions';
import type {
  CampaignOffer,
  CampaignOffersFailure,
} from '../../contracts/promotions-campaign.facade';
import { campaignOffers } from '../campaign-offers-flow';
import type { PromotionsDependencies } from '../promotions-dependencies';

/** `promotions.describe-campaign-offers`: the promotions of a marketing campaign, with their spend. */
export class DescribeCampaignOffers extends UseCase<
  { readonly promotionIds: readonly Id<'Promotion'>[] },
  readonly CampaignOffer[],
  CampaignOffersFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.describe-campaign-offers',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_PROMOTION_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly promotionIds: readonly Id<'Promotion'>[] },
  ) {
    return campaignOffers(this.deps, context, input);
  }
}
