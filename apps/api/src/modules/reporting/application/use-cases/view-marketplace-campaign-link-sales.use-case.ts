import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_SETTLEMENT_VIEW } from '../../../commission-payouts';
import {
  MARKETING_CAMPAIGN_VIEW,
  type LinkForReport,
  type OrderSourcesForReport,
} from '../../../marketing';
import { PROMOTIONS_PROMOTION_MANAGE } from '../../../promotions';
import {
  campaignLinkSalesOf,
  type CampaignLinkSales,
  type OrderOrigin,
} from '../../domain/campaign-link-sales';
import { windowOf, type ResolvedPeriod } from '../../domain/period';
import type { KpiFailure, KpiInput } from '../admin-kpi-flow';
import { marketingSection, readRows, type MarketingDependencies } from '../marketing-flow';
import type { AdminKpiReader } from '../ports/admin-kpi-reader';
import type { CampaignReportReader } from '../ports/campaign-report-reader';
import type { CampaignSources } from '../ports/campaign-sources';

/** How long before its payment an order of the period can have been placed. */
const DAYS_TO_PAY = 7;
/** The source is stored after the payment step, so maybe just after the day the order was paid. */
const HOURS_TO_STORE = 1;

export interface CampaignLinkSalesDependencies extends Pick<
  MarketingDependencies,
  'unitOfWork' | 'zone' | 'clock'
> {
  readonly reader: Pick<CampaignReportReader, 'sellerOrdersOf'>;
  readonly sales: Pick<AdminKpiReader, 'dailyTotals'>;
  readonly sources: Pick<CampaignSources, 'orderSources'>;
}

export interface CampaignLinkSalesAnswer {
  readonly period: ResolvedPeriod;
  readonly generatedAt: Temporal.Instant;
  readonly currency: string;
  readonly linkSales:
    /** The Market has no marketing module on: there is no card. */
    | { readonly status: 'off' }
    | ({
        /** False: the Market counts no links now, so only older orders can have one. */
        readonly countsLinks: boolean;
      } & (
        | { readonly status: 'too-many-orders' }
        | (CampaignLinkSales & { readonly links: readonly LinkForReport[] })
      ));
}

/** Marketing's orders in reporting's words: which partner a code is of does not matter here. */
const originsOf = (orders: NonNullable<OrderSourcesForReport['orders']>): readonly OrderOrigin[] =>
  orders.map(({ orderId, source, friendIfFirst }) => ({
    orderId,
    source:
      source === null
        ? null
        : source.kind === 'CAMPAIGN_LINK'
          ? { kind: 'link', id: source.id }
          : { kind: 'code' },
    friendIfFirst,
  }));

/**
 * `reporting.view-marketplace-campaign-link-sales` (marketing plan PR 4.5): the orders paid in the
 * period that a campaign link, a partner's code or a friend's invite brought, each counted once
 * under its one source, against the period's GMV. Marketing tells the sources as the caller, and
 * whether a friend's invite counts is decided by the buyer's first order. Keys
 * `commission-payouts.settlement.view`, `promotions.promotion.manage` and `marketing.campaign.view`,
 * a platform admin acting as themselves. `not-enough-data` below five orders.
 */
export class ViewMarketplaceCampaignLinkSales extends UseCase<
  KpiInput,
  CampaignLinkSalesAnswer,
  KpiFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.view-marketplace-campaign-link-sales',
    rule: {
      kind: 'permissions',
      allOf: [
        COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key,
        PROMOTIONS_PROMOTION_MANAGE.key,
        MARKETING_CAMPAIGN_VIEW.key,
      ],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CampaignLinkSalesDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: KpiInput,
  ): Promise<Result<CampaignLinkSalesAnswer, KpiFailure>> {
    return marketingSection('campaign-link-sales', this.deps, context, input, async (scope) => {
      const { period, currency, zone, generatedAt } = scope;
      const answer = (linkSales: CampaignLinkSalesAnswer['linkSales']) =>
        ok({ period, generatedAt, currency, linkSales });
      const { from, to } = windowOf(period.current, zone);
      const placed = {
        from: from.subtract({ hours: 24 * DAYS_TO_PAY }),
        to: to.add({ hours: HOURS_TO_STORE }),
      };
      const sources = await this.deps.sources.orderSources(context, placed);
      if (!sources.ok) {
        return sources.error.code === 'marketing.unavailable'
          ? answer({ status: 'off' })
          : err(sources.error);
      }
      const { countsLinks, orders, links } = sources.value;
      if (orders === null) return answer({ status: 'too-many-orders', countsLinks });
      const { market } = context;
      const orderIds = orders.map((one) => one.orderId);
      const [sellerOrders, sales] = await readRows(
        { ...this.deps, reader: this.deps },
        context,
        ({ reader, sales: totals }) =>
          Promise.all([
            reader.sellerOrdersOf(market, currency, orderIds, period.current),
            totals.dailyTotals(market, currency, period.current),
          ]),
      );
      const gmv = sales.days.reduce((sum, day) => sum + day.goodsAmount, 0n);
      const result = campaignLinkSalesOf(originsOf(orders), sellerOrders, gmv);
      const named = new Set<string>(
        result.status === 'available'
          ? result.rows.flatMap(({ source }) => (source.kind === 'link' ? [source.id] : []))
          : [],
      );
      return answer({ ...result, countsLinks, links: links.filter(({ id }) => named.has(id)) });
    });
  }
}
