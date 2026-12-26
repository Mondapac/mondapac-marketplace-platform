import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type {
  MarketingMailSlotRepository,
  StoredMarketingMailSlots,
} from '../../src/modules/notifications/application/ports/marketing-mail-slot.repository';
import type { MarketingMailRules } from '../../src/modules/notifications/application/ports/marketing-mail-rules';
import type {
  MarketingMailSlots,
  QuietHours,
} from '../../src/modules/notifications/domain/marketing-mail-limits';
import type { MarketRegistry } from '../../src/platform/market-config/market-registry';

/** The slots in memory, with the compare-and-set of the table. */
export class MemoryMarketingMailSlots implements MarketingMailSlotRepository {
  readonly rows = new Map<string, StoredMarketingMailSlots>();
  /** Runs once before the next write, as another job would between the read and the write. */
  beforeWrite: (() => void) | null = null;

  static key = (market: MarketContext, accountId: string) => `${market.marketId}|${accountId}`;

  #interrupt(): void {
    const other = this.beforeWrite;
    this.beforeWrite = null;
    other?.();
  }
  find(market: MarketContext, accountId: Id<'Account'>) {
    return Promise.resolve(this.rows.get(MemoryMarketingMailSlots.key(market, accountId)) ?? null);
  }
  insert(market: MarketContext, accountId: Id<'Account'>, slots: MarketingMailSlots) {
    this.#interrupt();
    const key = MemoryMarketingMailSlots.key(market, accountId);
    if (this.rows.has(key)) return Promise.resolve(false);
    this.rows.set(key, { ...slots, version: 1 });
    return Promise.resolve(true);
  }
  replace(
    market: MarketContext,
    accountId: Id<'Account'>,
    version: number,
    slots: MarketingMailSlots,
  ) {
    this.#interrupt();
    const key = MemoryMarketingMailSlots.key(market, accountId);
    if (this.rows.get(key)?.version !== version) return Promise.resolve(false);
    this.rows.set(key, { ...slots, version: version + 1 });
    return Promise.resolve(true);
  }
  remove(market: MarketContext, accountId: Id<'Account'>, version: number) {
    this.#interrupt();
    const key = MemoryMarketingMailSlots.key(market, accountId);
    if (this.rows.get(key)?.version !== version) return Promise.resolve(false);
    return Promise.resolve(this.rows.delete(key));
  }
  purgeLatestBefore(market: MarketContext, cutoff: Temporal.Instant, limit: number) {
    const old = [...this.rows]
      .filter(
        ([key, row]) =>
          key.startsWith(`${market.marketId}|`) && Temporal.Instant.compare(row.latest, cutoff) < 0,
      )
      .slice(0, limit);
    for (const [key] of old) this.rows.delete(key);
    return Promise.resolve(old.length);
  }
}

/** A sender Business details name in full. */
export const identifiedSender = { isIdentified: () => Promise.resolve(true) };

/** An empty quiet window, for a test whose hours are about something else. */
export const NEVER_QUIET = { from: '00:00', until: '00:00' };

/** Two in seven days, as every Market starts, with these quiet hours; null hours: no rule at all. */
export const marketingRules = (quietNow: () => QuietHours | null): MarketingMailRules => ({
  inForce: () => {
    const quiet = quietNow();
    return Promise.resolve(quiet === null ? null : { perWindow: 2, windowDays: 7, quiet });
  },
});

/** The quiet hours a Market starts with. */
export function startingQuietHours(markets: MarketRegistry, market: MarketContext): QuietHours {
  const { quietFrom, quietUntil } = markets.get(market.marketId).notifications!.marketingMail!;
  return { from: quietFrom, until: quietUntil };
}
