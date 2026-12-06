import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  MarketLanguageChange,
  MarketLanguageHistoryEntry,
  MarketLanguageRecord,
  MarketLanguageRepository,
} from '../application/ports/market-language.repository';
import type { LanguageHistoryState, LanguageState } from '../domain/market-language';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

interface Row {
  readonly id: string;
  readonly language: string;
  readonly state: string;
  readonly version: number;
  readonly firstPublishedAt: Date | null;
  readonly addedAt: Date;
  readonly updatedAt: Date;
}

const recordOf = (row: Row): MarketLanguageRecord => ({
  id: row.id as Id<'MarketLanguage'>,
  language: row.language,
  state: row.state as LanguageState,
  version: row.version,
  firstPublishedAt: row.firstPublishedAt === null ? null : toInstant(row.firstPublishedAt),
  addedAt: toInstant(row.addedAt),
  updatedAt: toInstant(row.updatedAt),
});

const SELECT = {
  id: true,
  language: true,
  state: true,
  version: true,
  firstPublishedAt: true,
  addedAt: true,
  updatedAt: true,
} as const;

/**
 * {@link MarketLanguageRepository} on `languages.market_languages` and its insert-only history
 * `languages.market_language_history`, scoped by `marketId` in every `where`. A change or a removal
 * names the version it expects, so a concurrent change makes it touch no row.
 */
export class PrismaMarketLanguageRepository implements MarketLanguageRepository {
  constructor(private readonly prisma: PrismaService) {}

  async list(market: MarketContext): Promise<readonly MarketLanguageRecord[]> {
    const rows = await this.prisma.tx(market).languagesMarketLanguage.findMany({
      where: { marketId: market.marketId },
      select: SELECT,
      orderBy: { language: 'asc' },
    });
    return rows.map(recordOf);
  }

  async find(market: MarketContext, language: string): Promise<MarketLanguageRecord | null> {
    const row = await this.prisma.tx(market).languagesMarketLanguage.findFirst({
      where: { marketId: market.marketId, language },
      select: SELECT,
    });
    return row === null ? null : recordOf(row);
  }

  async add(
    market: MarketContext,
    record: MarketLanguageRecord,
    by: Id<'Account'>,
    history: MarketLanguageHistoryEntry,
  ): Promise<boolean> {
    const db = this.prisma.tx(market);
    // ON CONFLICT DO NOTHING: an admin who added the same language first wins, with no error that
    // would abort the unit.
    const inserted = await db.languagesMarketLanguage.createMany({
      data: [
        {
          id: record.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          language: record.language,
          state: record.state,
          version: record.version,
          firstPublishedAt: null,
          addedAt: toDate(record.addedAt),
          addedByAccountId: by,
          updatedAt: toDate(record.updatedAt),
          updatedByAccountId: by,
        },
      ],
      skipDuplicates: true,
    });
    if (inserted.count !== 1) return false;
    await this.appendHistory(market, history);
    return true;
  }

  async change(
    market: MarketContext,
    change: MarketLanguageChange,
    history: MarketLanguageHistoryEntry,
  ): Promise<boolean> {
    const updated = await this.prisma.tx(market).languagesMarketLanguage.updateMany({
      where: { marketId: market.marketId, id: change.id, version: change.expectedVersion },
      data: {
        state: change.state,
        version: change.expectedVersion + 1,
        firstPublishedAt: change.firstPublishedAt === null ? null : toDate(change.firstPublishedAt),
        updatedAt: toDate(change.at),
        updatedByAccountId: change.by,
      },
    });
    if (updated.count !== 1) return false;
    await this.appendHistory(market, history);
    return true;
  }

  async remove(
    market: MarketContext,
    id: Id<'MarketLanguage'>,
    expectedVersion: number,
    history: MarketLanguageHistoryEntry,
  ): Promise<boolean> {
    const removed = await this.prisma.tx(market).languagesMarketLanguage.deleteMany({
      where: {
        marketId: market.marketId,
        id,
        version: expectedVersion,
        state: 'draft',
        firstPublishedAt: null,
      },
    });
    if (removed.count !== 1) return false;
    await this.appendHistory(market, history);
    return true;
  }

  async history(
    market: MarketContext,
    language: string,
    limit: number,
  ): Promise<readonly MarketLanguageHistoryEntry[]> {
    const rows = await this.prisma.tx(market).languagesMarketLanguageHistory.findMany({
      where: { marketId: market.marketId, language },
      orderBy: [{ changedAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map((row) => ({
      id: row.id as Id<'MarketLanguageChange'>,
      languageId: row.languageId as Id<'MarketLanguage'>,
      language: row.language,
      version: row.version,
      fromState: row.fromState as LanguageState | null,
      toState: row.toState as LanguageHistoryState,
      reason: row.reason,
      changedAt: toInstant(row.changedAt),
      changedBy: row.changedByAccountId as Id<'Account'>,
    }));
  }

  private async appendHistory(
    market: MarketContext,
    entry: MarketLanguageHistoryEntry,
  ): Promise<void> {
    await this.prisma.tx(market).languagesMarketLanguageHistory.create({
      data: {
        id: entry.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        languageId: entry.languageId,
        language: entry.language,
        version: entry.version,
        fromState: entry.fromState,
        toState: entry.toState,
        reason: entry.reason,
        changedAt: toDate(entry.changedAt),
        changedByAccountId: entry.changedBy,
      },
    });
  }
}
