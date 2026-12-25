import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_POPUP_READ } from '../../../storefront';
import {
  viewContentCampaigns,
  type ContentCampaignsDependencies,
  type ContentCampaignsInput,
  type ContentCampaignsView,
} from '../content-campaigns-flow';
import type { MarketingFailure } from '../failures';

export { MAX_CONTENT_CAMPAIGNS_READ } from '../content-campaigns-flow';
export type { ContentCampaignsView, DatedContentKind } from '../content-campaigns-flow';

/**
 * `marketing.view-popup-campaigns`: the planned campaigns that decide when buyers see these popups, by
 * name and dates only. Needs the key that reads a popup, not `marketing.campaign.view`: who edits
 * one must know why buyers do not see it.
 */
export class ViewPopupCampaigns extends UseCase<
  ContentCampaignsInput,
  ContentCampaignsView,
  MarketingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.view-popup-campaigns',
    rule: { kind: 'permissions', allOf: [STOREFRONT_POPUP_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ContentCampaignsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: ContentCampaignsInput) {
    return viewContentCampaigns(this.deps, context, 'POPUP', input);
  }
}
