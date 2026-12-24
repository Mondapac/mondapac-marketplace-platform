import type { CallContext, Id } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { CampaignOffersFailure } from '../../contracts/promotions-campaign.facade';
import { campaignPlatformSpend } from '../campaign-offers-flow';
import type { PromotionsDependencies } from '../promotions-dependencies';

interface Input {
  readonly promotionIds: readonly Id<'Promotion'>[];
}

/** `promotions.campaign-platform-spend`: what the platform paid through the promotions of a campaign. */
export class CampaignPlatformSpendQuery extends UseCase<
  Input,
  ReadonlyMap<Id<'Promotion'>, bigint>,
  CampaignOffersFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.campaign-platform-spend',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return campaignPlatformSpend(this.deps, context, input);
  }
}
