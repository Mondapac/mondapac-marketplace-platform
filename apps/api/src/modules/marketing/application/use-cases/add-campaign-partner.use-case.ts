import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MARKETING_CAMPAIGN_MANAGE } from '../../contracts/permissions';
import type { CampaignPartnerRecord } from '../../domain/campaign-link';
import { addCampaignPartner, type CampaignLinkDependencies } from '../campaign-link-flow';
import type { MarketingFailure } from '../failures';

type Input = {
  readonly campaignId?: unknown;
  readonly promotionId?: unknown;
  readonly name?: unknown;
};

/** `marketing.add-campaign-partner`: says whose code a promotion is. */
export class AddCampaignPartner extends UseCase<Input, CampaignPartnerRecord, MarketingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.add-campaign-partner',
    rule: { kind: 'permissions', allOf: [MARKETING_CAMPAIGN_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CampaignLinkDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return addCampaignPartner(this.deps, context, input);
  }
}
