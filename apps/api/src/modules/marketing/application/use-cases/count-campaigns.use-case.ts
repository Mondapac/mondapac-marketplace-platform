import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MARKETING_CAMPAIGN_VIEW } from '../../contracts/permissions';
import { countCampaignList, type CampaignListCounts } from '../campaign-list-flow';
import type { MarketingFailure } from '../failures';
import type { MarketingDependencies } from '../marketing-dependencies';

export type { CampaignListCounts } from '../campaign-list-flow';

type Input = { readonly query?: unknown };

/** `marketing.count-campaigns`: how many campaigns each tab of the list holds. */
export class CountCampaigns extends UseCase<Input, CampaignListCounts, MarketingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.count-campaigns',
    rule: { kind: 'permissions', allOf: [MARKETING_CAMPAIGN_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MarketingDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return countCampaignList(this.deps, context, input);
  }
}
