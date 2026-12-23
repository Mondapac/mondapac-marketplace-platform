import { createHash } from 'node:crypto';
import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import { StorefrontSiteMenuTextsChangedEvent } from '../../domain/events';
import type { SiteMenu } from '../../domain/site-menu';

// The event that sends the labels of the left menu and the Browse menu to translation (PR 2.2).

/** Fixed namespace of the menus' aggregate ids; never change it (consumers key on the id). */
const AGGREGATE_NAMESPACE = 'storefront.site-menu.v1';

/** The one aggregate id of a Market's left or Browse menu: the same for every version. */
export function siteMenuAggregateId(
  market: MarketContext,
  menu: SiteMenu,
): Id<'StorefrontSiteMenu'> {
  const bytes = createHash('sha256')
    .update(`${AGGREGATE_NAMESPACE}:${market.marketId}:${menu}`)
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x70;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}` as Id<'StorefrontSiteMenu'>;
}

/** The event a publish of a menu records. */
export const siteMenuTextsChanged = (
  market: MarketContext,
  menu: SiteMenu,
  version: number,
  at: Temporal.Instant,
) =>
  StorefrontSiteMenuTextsChangedEvent.record({
    aggregateId: siteMenuAggregateId(market, menu),
    aggregateVersion: version,
    occurredAt: at,
    payload: {},
  });
