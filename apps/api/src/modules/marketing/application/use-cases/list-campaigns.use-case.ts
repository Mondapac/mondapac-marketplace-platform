import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MARKETING_CAMPAIGN_VIEW } from '../../contracts/permissions';
import { listCampaignPage, type CampaignListPage } from '../campaign-list-flow';
import type { MarketingFailure } from '../failures';
import type { MarketingDependencies } from '../marketing-dependencies';

export { CAMPAIGN_EXPORT_COLUMNS, CAMPAIGN_LIST_VIEWS } from '../campaign-list-flow';
export type { CampaignListPage, CampaignListRow } from '../campaign-list-flow';
export { CAMPAIGN_SORTS } from '../ports/campaign.repository';

type Input = { readonly query?: unknown };

/** `marketing.list-campaigns`: one page of the admin Campaigns super list. */
export class ListCampaigns extends UseCase<Input, CampaignListPage, MarketingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.list-campaigns',
    rule: { kind: 'permissions', allOf: [MARKETING_CAMPAIGN_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MarketingDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return listCampaignPage(this.deps, context, input);
  }
}
