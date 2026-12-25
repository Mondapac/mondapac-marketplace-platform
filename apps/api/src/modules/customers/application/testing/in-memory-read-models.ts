import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { CustomerReadModelRepository } from '../ports/customer-read-models.repository';
import type {
  CustomerDirectoryEntry,
  CustomerOrderFacts,
  CustomerStatsEntry,
} from '../../domain/customer-read-models';

/** {@link CustomerReadModelRepository} in memory, keyed by Market and account. */
export class InMemoryReadModels implements CustomerReadModelRepository {
  readonly directory = new Map<string, CustomerDirectoryEntry>();
  readonly stats = new Map<string, CustomerStatsEntry>();
  /** The facts last recorded, as given (the additive marks are the database test's). */
  droppedBefore: Temporal.Instant | null = null;
  readonly facts = new Map<string, CustomerOrderFacts & { keepSince: Temporal.Instant }>();

  private key(market: MarketContext, accountId: string): string {
    return `${market.marketId}:${accountId}`;
  }

  upsertDirectory(market: MarketContext, entry: CustomerDirectoryEntry) {
    this.directory.set(this.key(market, entry.accountId), entry);
    return Promise.resolve();
  }

  hasDirectory(market: MarketContext, accountId: Id<'Account'>) {
    return Promise.resolve(this.directory.has(this.key(market, accountId)));
  }

  signedUpAtOf(market: MarketContext, accountId: Id<'Account'>) {
    return Promise.resolve(this.directory.get(this.key(market, accountId))?.signedUpAt ?? null);
  }

  upsertStats(market: MarketContext, entry: CustomerStatsEntry) {
    this.stats.set(this.key(market, entry.accountId), entry);
    return Promise.resolve();
  }

  recordOrderFacts(market: MarketContext, facts: CustomerOrderFacts, keepSince: Temporal.Instant) {
    this.facts.set(this.key(market, facts.accountId), { ...facts, keepSince });
    return Promise.resolve();
  }

  dropOrderFactsBefore(_market: MarketContext, before: Temporal.Instant) {
    this.droppedBefore = before;
    return Promise.resolve();
  }

  ensureStats(market: MarketContext, accountId: Id<'Account'>) {
    const key = this.key(market, accountId);
    if (!this.stats.has(key)) {
      this.stats.set(key, {
        accountId,
        firstOrderAt: null,
        lastOrderAt: null,
        orderCount: 0,
        spentMinor: 0n,
        currency: null,
        refundCount: 0,
        refundedMinor: 0n,
      });
    }
    return Promise.resolve();
  }

  findStats(market: MarketContext, accountId: Id<'Account'>) {
    return Promise.resolve(this.stats.get(this.key(market, accountId)) ?? null);
  }

  directoryIds(market: MarketContext, after: Id<'Account'> | null, limit: number) {
    const prefix = `${market.marketId}:`;
    const ids = [...this.directory.keys()]
      .filter((key) => key.startsWith(prefix))
      .map((key) => key.slice(prefix.length) as Id<'Account'>)
      .filter((id) => after === null || id > after)
      .sort();
    return Promise.resolve(ids.slice(0, limit));
  }

  /** The customers whose account deletion is asked for. */
  readonly leaving = new Set<string>();

  lastOrderedPage(
    market: MarketContext,
    window: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
    after: Id<'Account'> | null,
    limit: number,
  ) {
    const rows = [...this.stats]
      .filter(
        ([key]) =>
          key.startsWith(`${market.marketId}:`) && this.directory.get(key)?.status === 'active',
      )
      .flatMap(([, { accountId, lastOrderAt }]) =>
        lastOrderAt !== null &&
        lastOrderAt.epochMilliseconds >= window.from.epochMilliseconds &&
        lastOrderAt.epochMilliseconds < window.to.epochMilliseconds &&
        (after === null || accountId > after)
          ? [{ accountId, lastOrderAt, leaving: this.leaving.has(accountId) }]
          : [],
      )
      .sort((a, b) => (a.accountId < b.accountId ? -1 : 1));
    return Promise.resolve(rows.slice(0, limit));
  }

  removeAllOf(market: MarketContext, accountId: Id<'Account'>) {
    this.directory.delete(this.key(market, accountId));
    this.stats.delete(this.key(market, accountId));
    this.facts.delete(this.key(market, accountId));
    return Promise.resolve();
  }
}
