import type { MarketContext } from '@mondapac/shared-kernel';
import type { LimitRepository, LimitVersion } from '../../src/platform/dated-limits';
import { StaleAggregateError } from '../../src/platform/unit-of-work/errors';

/** The limits of a module in memory, by Market. `failure` makes every read throw. */
export class MemoryLimits<S extends string> implements LimitRepository<S> {
  readonly rows: { readonly marketId: string; version: LimitVersion<S> }[] = [];
  failure: Error | null = null;
  locks = 0;

  lock(): Promise<void> {
    this.locks += 1;
    return Promise.resolve();
  }

  live(market: MarketContext) {
    return this.#read(market).then((all) => all.filter(({ cancelledAt }) => cancelledAt === null));
  }

  latest(market: MarketContext, limit: number) {
    return this.#read(market).then((all) => [...all].reverse().slice(0, limit));
  }

  find(market: MarketContext, id: LimitVersion<S>['id']) {
    return this.#read(market).then((all) => all.find((version) => version.id === id) ?? null);
  }

  insert({ marketId }: MarketContext, version: LimitVersion<S>): Promise<void> {
    this.rows.push({ marketId, version });
    return Promise.resolve();
  }

  approve(market: MarketContext, change: Parameters<LimitRepository<S>['approve']>[1]) {
    return this.#write(market, change);
  }

  cancel(market: MarketContext, change: Parameters<LimitRepository<S>['cancel']>[1]) {
    return this.#write(market, change);
  }

  #read({ marketId }: MarketContext): Promise<LimitVersion<S>[]> {
    if (this.failure !== null) return Promise.reject(this.failure);
    return Promise.resolve(
      this.rows.filter((row) => row.marketId === marketId).map(({ version }) => version),
    );
  }

  #write(
    { marketId }: MarketContext,
    change: Partial<LimitVersion<S>> & Pick<LimitVersion<S>, 'id'>,
  ): Promise<void> {
    const row = this.rows.find(
      (candidate) => candidate.marketId === marketId && candidate.version.id === change.id,
    );
    if (row === undefined || row.version.cancelledAt !== null) {
      return Promise.reject(new StaleAggregateError('LimitVersion', change.id));
    }
    row.version = { ...row.version, ...change };
    return Promise.resolve();
  }
}
