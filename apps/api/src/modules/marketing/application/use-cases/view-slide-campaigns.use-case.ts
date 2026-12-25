import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_SLIDE_READ } from '../../../storefront';
import {
  viewContentCampaigns,
  type ContentCampaignsDependencies,
  type ContentCampaignsInput,
  type ContentCampaignsView,
} from '../content-campaigns-flow';
import type { MarketingFailure } from '../failures';

/**
 * `marketing.view-slide-campaigns`: the planned campaigns that decide when buyers see these slides, by
 * name and dates only. `ids` are the ids of the slides, not of their sliders. Needs the key that reads a slide, not `marketing.campaign.view`: who edits
 * one must know why buyers do not see it.
 */
export class ViewSlideCampaigns extends UseCase<
  ContentCampaignsInput,
  ContentCampaignsView,
  MarketingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.view-slide-campaigns',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SLIDE_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ContentCampaignsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: ContentCampaignsInput) {
    return viewContentCampaigns(this.deps, context, 'SLIDE', input);
  }
}
