import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_SETTLEMENT_VIEW } from '../../../commission-payouts';
import { MARKETING_CAMPAIGN_VIEW } from '../../../marketing';
import { PROMOTIONS_PROMOTION_MANAGE } from '../../../promotions';
import { REPORTING_DELIVERY_REPORT_VIEW } from '../../contracts/permissions';
import { campaignMarginOf, type CampaignMargin } from '../../domain/campaign-report';
import { marketDayOf } from '../../domain/facts';
import { ledgerReadinessOf, matchLedgerDays, readinessWindow } from '../../domain/ledger';
import {
  readCampaign,
  type CampaignReportDependencies,
  type CampaignReportFailure,
  type CampaignReportInput,
  type CampaignScope,
  type NoCampaignOrders,
} from '../campaign-report-flow';
import type { NetRevenueKpiDependencies } from '../net-revenue-kpi-flow';

export interface CampaignMarginDependencies extends CampaignReportDependencies {
  readonly netRevenue: Pick<NetRevenueKpiDependencies['reader'], 'history'>;
  readonly ledger: NetRevenueKpiDependencies['ledger'];
}

export interface CampaignMarginAnswer extends CampaignScope {
  readonly answer: CampaignMargin | NoCampaignOrders;
}

/**
 * `reporting.view-campaign-margin` (marketing plan PR 4.4): what the orders of one campaign left
 * Mondapac, from the same rows and behind the same conditions as Net revenue. It takes the keys of
 * the net revenue breakdown and marketing's, so an admin without them gets the results alone.
 */
export class ViewCampaignMargin extends UseCase<
  CampaignReportInput,
  CampaignMarginAnswer,
  CampaignReportFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.view-campaign-margin',
    rule: {
      kind: 'permissions',
      allOf: [
        MARKETING_CAMPAIGN_VIEW.key,
        COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key,
        REPORTING_DELIVERY_REPORT_VIEW.key,
        PROMOTIONS_PROMOTION_MANAGE.key,
      ],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CampaignMarginDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: CampaignReportInput,
  ): Promise<Result<CampaignMarginAnswer, CampaignReportFailure>> {
    const { market } = context;
    const { reader, netRevenue, ledger, zone } = this.deps;
    return readCampaign(this.deps, context, input, async (_orders, sellerOrders, scope) => {
      const { currency, generatedAt } = scope;
      const paid = [...new Set(sellerOrders.map((one) => one.orderId))];
      const groups = await reader.netOf(market, currency, paid);
      // An order the net revenue rows do not know yet is still to be read.
      const known = groups.reduce((sum, group) => sum + group.orders, 0);
      const unread = { status: 'waiting' as const, orders: paid.length - known, gmv: 0n, net: 0n };
      const window = readinessWindow(marketDayOf(generatedAt, zone.zoneOf(market)));
      const history = await netRevenue.history(market);
      const match = await ledger.matchFacts(market, currency, window);
      const days = matchLedgerDays(window, match.paid, match.commission, match.knownUnpaid);
      const readiness = ledgerReadinessOf(await ledger.backfillState(market), window, days);
      return campaignMarginOf([...groups, unread], sellerOrders, history, readiness);
    });
  }
}
