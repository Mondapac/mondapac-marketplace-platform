import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_SETTLEMENT_VIEW } from '../../../commission-payouts';
import { MARKETING_CAMPAIGN_VIEW } from '../../../marketing';
import { PROMOTIONS_PROMOTION_MANAGE } from '../../../promotions';
import { campaignResultsOf, type CampaignResults } from '../../domain/campaign-report';
import {
  readCampaign,
  type CampaignReportDependencies,
  type CampaignReportFailure,
  type CampaignReportInput,
  type CampaignScope,
  type NoCampaignOrders,
} from '../campaign-report-flow';

export type { CampaignReportFailure, NoCampaignOrders };

export interface CampaignResultsAnswer extends CampaignScope {
  readonly answer: CampaignResults | NoCampaignOrders;
}

/**
 * `reporting.view-campaign-results` (marketing plan PR 4.4): the orders, sales, buyers and discount
 * cost of one campaign, and what each of its links and partner codes brought. Sales need the
 * finance key and discount costs promotions' key, as on Analytics > Marketing; the campaign needs
 * marketing's. A platform admin acting as themselves.
 */
export class ViewCampaignResults extends UseCase<
  CampaignReportInput,
  CampaignResultsAnswer,
  CampaignReportFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.view-campaign-results',
    rule: {
      kind: 'permissions',
      allOf: [
        MARKETING_CAMPAIGN_VIEW.key,
        COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key,
        PROMOTIONS_PROMOTION_MANAGE.key,
      ],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CampaignReportDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: CampaignReportInput,
  ): Promise<Result<CampaignResultsAnswer, CampaignReportFailure>> {
    return readCampaign(this.deps, context, input, campaignResultsOf);
  }
}
