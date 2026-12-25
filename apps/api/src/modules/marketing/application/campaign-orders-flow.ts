import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  MAX_CAMPAIGN_ORDERS,
  MAX_PERIOD_ORDERS,
  type CampaignForReport,
  type CampaignForReportFailure,
  type OrderSourcesForReport,
  type OrderSourcesForReportFailure,
  type OrderSourcesWindow,
} from '../contracts/marketing-report.facade';
import { campaignStateOf } from '../domain/campaign';
import type { CampaignLinkDependencies } from './campaign-link-flow';
import { campaignIdOf, opened } from './shared';

/**
 * A campaign as its report starts from it (marketing plan PR 4.4): its time, the promotions whose
 * discounts are its own, and the orders whose one source is one of its links or partner codes. A
 * code follows its promotion's dates, so only orders placed while the campaign ran are its orders; a
 * link was opened while it ran and counts for the seven days after.
 */
export async function campaignForReport(
  deps: CampaignLinkDependencies,
  context: CallContext,
  input: { readonly campaignId?: unknown },
): Promise<Result<CampaignForReport, CampaignForReportFailure>> {
  const open = opened(deps, context);
  if (!open.ok) {
    const off = open.error.code === 'marketing.unavailable';
    return err({ code: off ? 'marketing.unavailable' : 'access.denied' });
  }
  const id = campaignIdOf(input.campaignId);
  if (!id.ok) return err({ code: 'marketing.not-found' });
  const { market } = context;
  const now = deps.clock.now();
  return deps.unitOfWork.run<CampaignForReport, CampaignForReportFailure>(
    market,
    async () => {
      const campaign = await deps.campaigns.find(market, id.value);
      if (campaign === null) return err({ code: 'marketing.not-found' });
      const state = campaignStateOf(campaign, now);
      const { startsAt, endsAt, currency } = campaign;
      const { campaignLinks: countsLinks } = open.value.settings;
      const base = { state, startsAt, endsAt, currency, countsLinks };
      if (state === 'DRAFT' || state === 'SCHEDULED') {
        return ok({ ...base, promotionIds: [], orders: [] });
      }
      const promotions = await deps.campaigns.linksOf(market, id.value);
      const partners = await deps.links.partnersOf(market, id.value);
      const orders = await deps.links.sourcedOrders(
        market,
        id.value,
        { from: startsAt, to: endsAt },
        MAX_CAMPAIGN_ORDERS + 1,
      );
      return ok({
        ...base,
        promotionIds: [
          ...new Set([...promotions, ...partners].map(({ promotionId }) => promotionId)),
        ],
        orders: orders.length > MAX_CAMPAIGN_ORDERS ? null : orders,
      });
    },
    { readOnly: true },
  );
}

/** The one source of every order placed in the window, over all campaigns (marketing plan PR 4.5). */
export async function orderSourcesForReport(
  deps: CampaignLinkDependencies,
  context: CallContext,
  window: OrderSourcesWindow,
): Promise<Result<OrderSourcesForReport, OrderSourcesForReportFailure>> {
  const open = opened(deps, context);
  if (!open.ok) {
    const off = open.error.code === 'marketing.unavailable';
    return err({ code: off ? 'marketing.unavailable' : 'access.denied' });
  }
  const { market } = context;
  const { campaignLinks: countsLinks } = open.value.settings;
  return deps.unitOfWork.run<OrderSourcesForReport, OrderSourcesForReportFailure>(
    market,
    async () => {
      const orders = await deps.links.sourcesIn(market, window, MAX_PERIOD_ORDERS + 1);
      if (orders === null) return ok({ countsLinks, orders: null, links: [] });
      const linkIds = orders.flatMap(({ source }) =>
        source?.kind === 'CAMPAIGN_LINK' ? [source.id] : [],
      );
      const links = await deps.links.linksForReport(market, [...new Set(linkIds)]);
      return ok({ countsLinks, orders, links });
    },
    { readOnly: true },
  );
}
