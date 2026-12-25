import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { FULL_ACCESS } from '../../domain/translator-scope';
import type { TranslatorAccessReader } from '../ports/translator-access';
import type {
  TranslatorScopeRecord,
  TranslatorScopeRepository,
} from '../ports/translator-scope.repository';

/** In-memory {@link TranslatorScopeRepository}. */
export class InMemoryTranslatorScopes implements TranslatorScopeRepository {
  readonly rows = new Map<string, TranslatorScopeRecord>();
  /** Set to make every read throw, as an unreadable store does. */
  failing = false;

  private readonly idOf = (market: MarketContext, accountId: string): string =>
    `${market.marketId}\u0000${accountId}`;

  list(market: MarketContext): Promise<readonly TranslatorScopeRecord[]> {
    return Promise.resolve(
      [...this.rows.entries()]
        .filter(([id]) => id.startsWith(`${market.marketId}\u0000`))
        .map(([, row]) => row)
        .sort((a, b) => (a.accountId < b.accountId ? -1 : 1)),
    );
  }

  find(market: MarketContext, accountId: Id<'Account'>): Promise<TranslatorScopeRecord | null> {
    if (this.failing) return Promise.reject(new Error('store unreadable'));
    return Promise.resolve(this.rows.get(this.idOf(market, accountId)) ?? null);
  }

  put(market: MarketContext, record: TranslatorScopeRecord): Promise<boolean> {
    const id = this.idOf(market, record.accountId);
    if ((this.rows.get(id)?.version ?? 0) !== record.version - 1) return Promise.resolve(false);
    this.rows.set(id, record);
    return Promise.resolve(true);
  }

  remove(
    market: MarketContext,
    accountId: Id<'Account'>,
    expectedVersion: number,
  ): Promise<boolean> {
    const id = this.idOf(market, accountId);
    if (this.rows.get(id)?.version !== expectedVersion) return Promise.resolve(false);
    this.rows.delete(id);
    return Promise.resolve(true);
  }
}

/** The access of a colleague: every language and every surface. */
export const fullTranslatorAccess: TranslatorAccessReader = {
  accessOf: () => Promise.resolve(FULL_ACCESS),
  limitOf: () => Promise.resolve(FULL_ACCESS),
};
