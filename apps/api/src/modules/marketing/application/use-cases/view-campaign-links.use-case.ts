import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MARKETING_CAMPAIGN_VIEW } from '../../contracts/permissions';
import {
  viewCampaignLinks,
  type CampaignLinkDependencies,
  type CampaignLinksView,
} from '../campaign-link-flow';
import type { MarketingFailure } from '../failures';

type Input = {
  readonly campaignId?: unknown;
};

export type { CampaignLinksView, CampaignPartnerView } from '../campaign-link-flow';

/** `marketing.view-campaign-links`: the links and partner codes of a campaign. */
export class ViewCampaignLinks extends UseCase<Input, CampaignLinksView, MarketingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.view-campaign-links',
    rule: { kind: 'permissions', allOf: [MARKETING_CAMPAIGN_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CampaignLinkDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return viewCampaignLinks(this.deps, context, input);
  }
}
