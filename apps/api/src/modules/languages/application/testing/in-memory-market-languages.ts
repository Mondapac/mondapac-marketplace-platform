import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { DecidedBy } from '../../domain/owner-order';
import type { LanguageSurface } from '../../domain/surfaces';
import type {
  MarketLanguageChange,
  MarketLanguageHistoryEntry,
  MarketLanguageRecord,
  MarketLanguageRepository,
} from '../ports/market-language.repository';

/** In-memory {@link MarketLanguageRepository}: one list of rows and one history per Market. */
export class InMemoryMarketLanguages implements MarketLanguageRepository {
  readonly rows = new Map<string, MarketLanguageRecord[]>();
  readonly historyRows = new Map<string, MarketLanguageHistoryEntry[]>();
  /** Set to make every call throw, as an unreadable store does. */
  failing = false;

  private of(market: MarketContext): MarketLanguageRecord[] {
    if (this.failing) throw new Error('store unreadable');
    const rows = this.rows.get(market.marketId) ?? [];
    this.rows.set(market.marketId, rows);
    return rows;
  }

  log(market: MarketContext, entry: MarketLanguageHistoryEntry): void {
    const rows = this.historyRows.get(market.marketId) ?? [];
    rows.push(entry);
    this.historyRows.set(market.marketId, rows);
  }

  list(market: MarketContext): Promise<readonly MarketLanguageRecord[]> {
    return Promise.resolve([...this.of(market)]);
  }

  find(market: MarketContext, language: string): Promise<MarketLanguageRecord | null> {
    return Promise.resolve(this.of(market).find((row) => row.language === language) ?? null);
  }

  hold(market: MarketContext, id: Id<'MarketLanguage'>, expectedVersion: number): Promise<boolean> {
    return Promise.resolve(
      this.of(market).some((row) => row.id === id && row.version === expectedVersion),
    );
  }

  add(
    market: MarketContext,
    record: MarketLanguageRecord,
    _by: DecidedBy,
    history: MarketLanguageHistoryEntry,
  ): Promise<boolean> {
    const rows = this.of(market);
    if (rows.some((row) => row.language === record.language)) return Promise.resolve(false);
    rows.push(record);
    this.log(market, history);
    return Promise.resolve(true);
  }

  change(
    market: MarketContext,
    change: MarketLanguageChange,
    history: MarketLanguageHistoryEntry,
  ): Promise<boolean> {
    const rows = this.of(market);
    const index = rows.findIndex(
      (row) => row.id === change.id && row.version === change.expectedVersion,
    );
    if (index === -1) return Promise.resolve(false);
    rows[index] = {
      ...rows[index]!,
      state: change.state,
      version: change.expectedVersion + 1,
      firstPublishedAt: change.firstPublishedAt,
      updatedAt: change.at,
    };
    this.log(market, history);
    return Promise.resolve(true);
  }

  everRemoved(market: MarketContext, language: string): Promise<boolean> {
    return Promise.resolve(
      (this.historyRows.get(market.marketId) ?? []).some(
        (row) => row.language === language && row.surface === 'site' && row.toState === 'removed',
      ),
    );
  }

  remove(
    market: MarketContext,
    id: Id<'MarketLanguage'>,
    expectedVersion: number,
    history: MarketLanguageHistoryEntry,
  ): Promise<boolean> {
    const rows = this.of(market);
    const index = rows.findIndex(
      (row) =>
        row.id === id &&
        row.version === expectedVersion &&
        row.state === 'draft' &&
        row.firstPublishedAt === null,
    );
    if (index === -1) return Promise.resolve(false);
    rows.splice(index, 1);
    this.log(market, history);
    return Promise.resolve(true);
  }

  history(
    market: MarketContext,
    language: string,
    surface: LanguageSurface,
    limit: number,
  ): Promise<readonly MarketLanguageHistoryEntry[]> {
    const rows = (this.historyRows.get(market.marketId) ?? [])
      .filter((row) => row.language === language && row.surface === surface)
      .slice()
      .reverse();
    return Promise.resolve(rows.slice(0, limit));
  }

  publishedBy(market: MarketContext, language: string, admin: Id<'Account'>): Promise<boolean> {
    return Promise.resolve(
      (this.historyRows.get(market.marketId) ?? []).some(
        (row) =>
          row.language === language &&
          row.surface === 'site' &&
          row.toState === 'published' &&
          row.changedBy === admin,
      ),
    );
  }
}
