import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  OrderSourcesForReport,
  OrderSourcesForReportFailure,
  OrderSourcesWindow,
} from '../../contracts/marketing-report.facade';
import { MARKETING_CAMPAIGN_VIEW } from '../../contracts/permissions';
import type { CampaignLinkDependencies } from '../campaign-link-flow';
import { orderSourcesForReport } from '../campaign-orders-flow';

/** `marketing.view-order-sources-for-report`: where the orders placed in a period came from. */
export class ViewOrderSourcesForReport extends UseCase<
  OrderSourcesWindow,
  OrderSourcesForReport,
  OrderSourcesForReportFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.view-order-sources-for-report',
    rule: { kind: 'permissions', allOf: [MARKETING_CAMPAIGN_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CampaignLinkDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: OrderSourcesWindow) {
    return orderSourcesForReport(this.deps, context, input);
  }
}
