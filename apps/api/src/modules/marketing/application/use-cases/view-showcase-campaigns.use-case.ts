import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_SHOWCASE_READ } from '../../../storefront';
import {
  viewContentCampaigns,
  type ContentCampaignsDependencies,
  type ContentCampaignsInput,
  type ContentCampaignsView,
} from '../content-campaigns-flow';
import type { MarketingFailure } from '../failures';

/**
 * `marketing.view-showcase-campaigns`: the planned campaigns that decide when buyers see these showcases, by
 * name and dates only. Needs the key that reads a showcase, not `marketing.campaign.view`: who edits
 * one must know why buyers do not see it.
 */
export class ViewShowcaseCampaigns extends UseCase<
  ContentCampaignsInput,
  ContentCampaignsView,
  MarketingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.view-showcase-campaigns',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SHOWCASE_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ContentCampaignsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: ContentCampaignsInput) {
    return viewContentCampaigns(this.deps, context, 'SHOWCASE', input);
  }
}
