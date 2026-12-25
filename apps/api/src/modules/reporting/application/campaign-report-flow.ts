import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result, Temporal } from '@mondapac/shared-kernel';
import { isPlatformAdminActor } from '../../../platform/authz';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import {
  MAX_CAMPAIGN_ORDERS,
  type CampaignForReport,
  type CampaignForReportFailure,
} from '../../marketing';
import {
  campaignOrdersOf,
  firstOrdersOf,
  withoutLinksOf,
  type CampaignOrders,
  type CampaignOrderSource,
  type CampaignSellerOrder,
} from '../domain/campaign-report';
import { marketDayOf } from '../domain/facts';
import type { DayRange } from '../domain/period';
import type { CampaignReportReader } from './ports/campaign-report-reader';
import type { CampaignSources } from './ports/campaign-sources';
import type { MarketingReader } from './ports/discount-use-store';
import type { MarketZone } from './ports/market-zone';

const logger = new Logger('CampaignReport');

export interface CampaignReportDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly reader: CampaignReportReader;
  readonly uses: Pick<MarketingReader, 'historyRead'>;
  readonly sources: Pick<CampaignSources, 'campaign'>;
  readonly zone: MarketZone;
  readonly clock: Clock;
}

export interface CampaignReportInput {
  readonly campaignId: string;
}

export type CampaignReportFailure = CampaignForReportFailure;

/** Why a campaign has no figures at all. */
export type NoCampaignOrders =
  | 'not-started'
  /** The discounts of older orders are still being read, so a sum would be short. */
  | 'preparing'
  | 'too-many-orders';

/**
 * How long after the end an order of the campaign can still be paid: a link counts for seven days,
 * and a payment is confirmed within days of the order.
 */
const DAYS_AFTER_END = 14;

/** What both reads of a campaign answer beside their figures. */
export interface CampaignScope {
  readonly campaign: Pick<CampaignForReport, 'state' | 'countsLinks'>;
  readonly currency: string;
  readonly generatedAt: Temporal.Instant;
}

/** Marketing's orders by id with what brought each, in reporting's words. */
const sourcesOf = (
  orders: NonNullable<CampaignForReport['orders']>,
): ReadonlyMap<string, CampaignOrderSource> =>
  new Map(
    orders.map(({ orderId, source }) => [
      orderId,
      { kind: source.kind === 'CAMPAIGN_LINK' ? 'link' : 'partner', id: source.id },
    ]),
  );

/** The orders of the campaign and their paid seller orders. In a read-only unit. */
async function readOrders(
  deps: CampaignReportDependencies,
  context: CallContext,
  campaign: CampaignForReport,
): Promise<
  | NoCampaignOrders
  | { readonly orders: CampaignOrders; readonly sellerOrders: readonly CampaignSellerOrder[] }
> {
  const { market } = context;
  const { currency, startsAt, endsAt } = campaign;
  if (campaign.orders === null) return 'too-many-orders';
  if (!(await deps.uses.historyRead(market))) return 'preparing';
  const zone = deps.zone.zoneOf(market);
  const range: DayRange = {
    from: marketDayOf(startsAt, zone),
    to: marketDayOf(endsAt.add({ hours: 24 * DAYS_AFTER_END }), zone),
  };
  const limit = MAX_CAMPAIGN_ORDERS + 1;
  const uses = await deps.reader.usesOf(market, currency, campaign.promotionIds, range, limit);
  if (uses.length === limit) return 'too-many-orders';
  const orders = campaignOrdersOf(campaign, sourcesOf(campaign.orders), uses);
  if (orders.orderIds.length > MAX_CAMPAIGN_ORDERS) return 'too-many-orders';
  const sellerOrders = await deps.reader.sellerOrdersOf(market, currency, orders.orderIds, range);
  const invited = new Set<string>(
    campaign.orders.filter((one) => one.friendIfFirst).map((one) => one.orderId),
  );
  const own = withoutLinksOf(campaign, orders, firstOrdersOf(invited, sellerOrders));
  const kept = new Set(own.orderIds);
  return { orders: own, sellerOrders: sellerOrders.filter((one) => kept.has(one.orderId)) };
}

/**
 * One read of a campaign's results for a platform admin acting as themselves: marketing tells the
 * campaign as the caller, then `answerOf` works on its orders in one read-only unit (ADR-0025).
 * Whatever throws is `access.unavailable`, logged by its class only.
 */
export async function readCampaign<A>(
  deps: CampaignReportDependencies,
  context: CallContext,
  input: CampaignReportInput,
  answerOf: (
    orders: CampaignOrders,
    sellerOrders: readonly CampaignSellerOrder[],
    scope: CampaignScope,
  ) => Promise<A> | A,
): Promise<
  Result<CampaignScope & { readonly answer: A | NoCampaignOrders }, CampaignReportFailure>
> {
  if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
  const { market } = context;
  try {
    const found = await deps.sources.campaign(context, input.campaignId);
    if (!found.ok) return found;
    const campaign = found.value;
    const { state, countsLinks, currency } = campaign;
    const scope: CampaignScope = {
      campaign: { state, countsLinks },
      currency,
      generatedAt: deps.clock.now(),
    };
    if (state === 'DRAFT' || state === 'SCHEDULED') return ok({ ...scope, answer: 'not-started' });
    const unit = await deps.unitOfWork.run<A | NoCampaignOrders, never>(
      market,
      async () => {
        const read = await readOrders(deps, context, campaign);
        if (typeof read === 'string') return ok(read);
        return ok(await answerOf(read.orders, read.sellerOrders, scope));
      },
      { readOnly: true },
    );
    return unit.ok ? ok({ ...scope, answer: unit.value }) : err({ code: 'access.unavailable' });
  } catch (error) {
    logger.warn({
      msg: 'reporting.campaign-report.read-failed',
      thrown:
        error instanceof Error && /^[A-Za-z0-9_]{1,64}$/.test(error.constructor.name)
          ? error.constructor.name
          : 'unknown',
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return err({ code: 'access.unavailable' });
  }
}
