import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MARKETING_CAMPAIGN_VIEW } from '../../contracts/permissions';
import { viewCampaign, type CampaignDetails } from '../campaign-read-flow';
import type { MarketingFailure } from '../failures';
import type { MarketingDependencies } from '../marketing-dependencies';

export type { CampaignContentItem } from '../campaign-content-flow';
export type { CampaignDetails, CampaignPart } from '../campaign-read-flow';

type Input = { readonly campaignId?: unknown };

/** `marketing.view-campaign`: one campaign with its offers and what is not ready. */
export class ViewCampaign extends UseCase<Input, CampaignDetails, MarketingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.view-campaign',
    rule: { kind: 'permissions', allOf: [MARKETING_CAMPAIGN_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MarketingDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return viewCampaign(this.deps, context, input);
  }
}
