import type { MarketContext, Temporal } from '@mondapac/shared-kernel';
import { deliveryCostOf, type DeliveryCostSource } from '../domain/delivery-cost';
import { marketDayOf } from '../domain/facts';
import type { DeliveryCostStore } from './ports/delivery-cost-store';
import type { MarketZone } from './ports/market-zone';

export interface DeliveryCostRecorderDependencies {
  readonly store: DeliveryCostStore;
  readonly zone: MarketZone;
}

/** A delivery as its owners reported it, and when that read began. */
export interface DeliveryRead {
  readonly source: DeliveryCostSource;
  readonly readAt: Temporal.Instant;
}

/**
 * The one write path of the delivery cost facts (delivery cost report, PR 1.3): the event worker,
 * the nightly reconcile and the backfill call it inside their own unit. A fact is the owners' state
 * as read, never a delta, so a repeated or late event converges. There is no rollup: each fact is a
 * row of its own and the store itself refuses an older read, so READ COMMITTED is enough.
 *
 * Refuses, before writing, a delivery in another currency than the Market's and a malformed amount
 * (`RangeError`).
 */
export class DeliveryCostRecorder {
  constructor(private readonly deps: DeliveryCostRecorderDependencies) {}

  async record(market: MarketContext, reads: readonly DeliveryRead[]): Promise<number> {
    if (reads.length === 0) return 0;
    const zone = this.deps.zone.zoneOf(market);
    const currency = this.deps.zone.currencyOf(market);
    const facts = reads.map(({ source, readAt }) => {
      if (source.currency !== currency) {
        throw new RangeError(
          `reporting: a delivery in ${source.currency} for a Market in ${currency}`,
        );
      }
      // Everything of a delivery belongs to the day it was paid, refunds and courier changes too.
      const paidDay = marketDayOf(source.paidAt, zone);
      return { source, cost: deliveryCostOf(source), paidDay, readAt };
    });
    await this.deps.store.put(market, facts);
    return facts.length;
  }
}
