import type { CallContext, Id } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { CampaignOffersFailure } from '../../contracts/promotions-campaign.facade';
import { stopCampaignOffers } from '../campaign-offers-flow';
import type { PromotionsDependencies } from '../promotions-dependencies';

interface Input {
  readonly campaignId: Id<'Campaign'>;
  readonly promotionIds: readonly Id<'Promotion'>[];
}

/** `promotions.stop-campaign-offers`: the budget of a campaign is used up, so its live promotions pause. */
export class StopCampaignOffers extends UseCase<
  Input,
  { readonly stopped: number },
  CampaignOffersFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.stop-campaign-offers',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return stopCampaignOffers(this.deps, context, input);
  }
}
