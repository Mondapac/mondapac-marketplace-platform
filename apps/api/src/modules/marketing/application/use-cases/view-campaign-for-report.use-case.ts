import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  CampaignForReport,
  CampaignForReportFailure,
} from '../../contracts/marketing-report.facade';
import { MARKETING_CAMPAIGN_VIEW } from '../../contracts/permissions';
import type { CampaignLinkDependencies } from '../campaign-link-flow';
import { campaignForReport } from '../campaign-orders-flow';

type Input = {
  readonly campaignId?: unknown;
};

/** `marketing.view-campaign-for-report`: the time, promotions and sourced orders of a campaign. */
export class ViewCampaignForReport extends UseCase<
  Input,
  CampaignForReport,
  CampaignForReportFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.view-campaign-for-report',
    rule: { kind: 'permissions', allOf: [MARKETING_CAMPAIGN_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CampaignLinkDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return campaignForReport(this.deps, context, input);
  }
}
