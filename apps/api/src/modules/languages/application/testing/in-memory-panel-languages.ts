import type { MarketContext } from '@mondapac/shared-kernel';
import type { PanelSurface } from '../../domain/surfaces';
import type { MarketLanguageHistoryEntry } from '../ports/market-language.repository';
import type {
  PanelLanguageChange,
  PanelLanguageRecord,
  PanelLanguageRepository,
} from '../ports/panel-language.repository';
import type { PublishGate, PublishGateAnswer } from '../ports/publish-gate';
import type { InMemoryMarketLanguages } from './in-memory-market-languages';

/** A site gate that gives every language the same answer. */
export const siteGateOf = (answer: () => Promise<PublishGateAnswer>): PublishGate => ({
  check: answer,
  checkMany: async (_context, languages) => {
    const given = await answer();
    return new Map(languages.map((language) => [language, given]));
  },
});

/** In-memory {@link PanelLanguageRepository}; its history rows go to the languages' one history. */
export class InMemoryPanelLanguages implements PanelLanguageRepository {
  readonly rows = new Map<string, PanelLanguageRecord[]>();
  /** Set to make every call throw, as an unreadable store does. */
  failing = false;

  constructor(private readonly languages?: InMemoryMarketLanguages) {}

  private of(market: MarketContext): PanelLanguageRecord[] {
    if (this.failing) throw new Error('store unreadable');
    const rows = this.rows.get(market.marketId) ?? [];
    this.rows.set(market.marketId, rows);
    return rows;
  }

  async list(market: MarketContext): Promise<readonly PanelLanguageRecord[]> {
    return Promise.resolve([...this.of(market)]);
  }

  async find(
    market: MarketContext,
    language: string,
    surface: PanelSurface,
  ): Promise<PanelLanguageRecord | null> {
    return Promise.resolve(
      this.of(market).find((row) => row.language === language && row.surface === surface) ?? null,
    );
  }

  async add(market: MarketContext, record: PanelLanguageRecord): Promise<boolean> {
    if ((await this.find(market, record.language, record.surface)) !== null) return false;
    this.of(market).push(record);
    return true;
  }

  change(
    market: MarketContext,
    change: PanelLanguageChange,
    history: MarketLanguageHistoryEntry | null,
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
      pagesSeen: change.pagesSeen,
      updatedAt: change.at,
    };
    if (history !== null) this.languages?.log(market, history);
    return Promise.resolve(true);
  }

  removeDrafts(market: MarketContext, language: string): Promise<void> {
    this.rows.set(
      market.marketId,
      this.of(market).filter(
        (row) =>
          row.language !== language || row.state !== 'draft' || row.firstPublishedAt !== null,
      ),
    );
    return Promise.resolve();
  }
}
