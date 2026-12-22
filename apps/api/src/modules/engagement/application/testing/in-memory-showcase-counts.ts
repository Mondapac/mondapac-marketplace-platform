import type { CallContext, Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import { Temporal as T } from '@mondapac/shared-kernel';
import type { ShowcaseCountIncrement, ShowcaseCountRow } from '../../domain/showcase-count';
import type { LiveShowcaseIds } from '../ports/live-showcases';
import type { ShowcaseCountRepository } from '../ports/showcase-count.repository';

/** One stored showcase count, as the primary key keeps it. */
export interface InMemoryShowcaseCount {
  readonly marketId: string;
  readonly showcaseId: string;
  readonly day: string;
  impressions: number;
  clicks: number;
  cartAdds: number;
  fallbackImpressions: number;
  updatedAt: Temporal.Instant;
}

/** The showcase counts per (Market, showcase, day), as the primary key keeps them. */
export class InMemoryShowcaseCounts implements ShowcaseCountRepository {
  readonly rows = new Map<string, InMemoryShowcaseCount>();
  /** The showcase ids of each `increment` call, in the order given. */
  readonly calls: string[][] = [];

  increment(
    market: MarketContext,
    day: Temporal.PlainDate,
    at: Temporal.Instant,
    increments: readonly ShowcaseCountIncrement[],
  ) {
    this.calls.push(increments.map((row) => row.showcaseId));
    for (const row of increments) {
      const key = `${market.marketId}|${row.showcaseId}|${day.toString()}`;
      const current = this.rows.get(key) ?? {
        marketId: market.marketId,
        showcaseId: row.showcaseId,
        day: day.toString(),
        impressions: 0,
        clicks: 0,
        cartAdds: 0,
        fallbackImpressions: 0,
        updatedAt: at,
      };
      current.impressions += row.impressions;
      current.clicks += row.clicks;
      current.cartAdds += row.cartAdds;
      current.fallbackImpressions += row.fallbackImpressions;
      current.updatedAt = at;
      this.rows.set(key, current);
    }
    return Promise.resolve();
  }

  daily(
    market: MarketContext,
    showcaseIds: readonly Id<'StorefrontShowcase'>[],
    from: Temporal.PlainDate,
    to: Temporal.PlainDate,
    limit: number,
  ): Promise<ShowcaseCountRow[]> {
    const asked = new Set<string>(showcaseIds);
    return Promise.resolve(
      [...this.rows.values()]
        .filter(
          (row) =>
            row.marketId === market.marketId &&
            asked.has(row.showcaseId) &&
            row.day >= from.toString() &&
            row.day <= to.toString(),
        )
        .sort((a, b) =>
          a.showcaseId === b.showcaseId
            ? a.day.localeCompare(b.day)
            : a.showcaseId.localeCompare(b.showcaseId),
        )
        .slice(0, limit)
        .map((row) => ({
          showcaseId: row.showcaseId,
          day: T.PlainDate.from(row.day),
          impressions: row.impressions,
          clicks: row.clicks,
          cartAdds: row.cartAdds,
          fallbackImpressions: row.fallbackImpressions,
        })),
    );
  }

  purgeBefore(market: MarketContext, day: Temporal.PlainDate) {
    let removed = 0;
    for (const [key, row] of this.rows) {
      if (row.marketId === market.marketId && row.day < day.toString()) {
        this.rows.delete(key);
        removed += 1;
      }
    }
    return Promise.resolve(removed);
  }
}

/** Storefront's live showcases per Market, set by the test. */
export class FakeLiveShowcases implements LiveShowcaseIds {
  readonly live = new Map<string, Set<string>>();
  /** Every list of ids asked about, in order. */
  readonly asked: (readonly string[])[] = [];

  serve(marketId: string, showcaseIds: readonly string[]) {
    this.live.set(marketId, new Set(showcaseIds));
  }

  of(context: CallContext, ids: readonly string[]): Promise<ReadonlySet<string>> {
    this.asked.push(ids);
    const live = this.live.get(context.market.marketId) ?? new Set<string>();
    return Promise.resolve(new Set(ids.filter((id) => live.has(id))));
  }
}
