import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { MarketLanguageHistoryEntry } from '../application/ports/market-language.repository';
import type {
  PagesSeen,
  PanelLanguageChange,
  PanelLanguageRecord,
  PanelLanguageRepository,
} from '../application/ports/panel-language.repository';
import type { LanguageState } from '../domain/market-language';
import { decidedColumns, type DecidedBy } from '../domain/owner-order';
import type { PanelSurface } from '../domain/surfaces';
import { appendLanguageHistory } from './prisma-market-language.repository';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

const SELECT = {
  id: true,
  language: true,
  surface: true,
  state: true,
  version: true,
  firstPublishedAt: true,
  pagesSeenAt: true,
  pagesSeenByAccountId: true,
  pagesSeenReleaseCheck: true,
  addedAt: true,
  updatedAt: true,
} as const;

interface Row {
  readonly id: string;
  readonly language: string;
  readonly surface: string;
  readonly state: string;
  readonly version: number;
  readonly firstPublishedAt: Date | null;
  readonly pagesSeenAt: Date | null;
  readonly pagesSeenByAccountId: string | null;
  readonly pagesSeenReleaseCheck: string | null;
  readonly addedAt: Date;
  readonly updatedAt: Date;
}

/** An account wins: a node of an older release leaves the check's name there. */
function pagesSeenOf(row: Row): PagesSeen | null {
  if (row.pagesSeenAt === null) return null;
  const at = toInstant(row.pagesSeenAt);
  if (row.pagesSeenByAccountId !== null) {
    return { at, by: row.pagesSeenByAccountId as Id<'Account'> };
  }
  return row.pagesSeenReleaseCheck === null
    ? null
    : { at, by: { releaseCheck: row.pagesSeenReleaseCheck } };
}

const pagesSeenColumns = (seen: PagesSeen | null) => ({
  pagesSeenAt: seen === null ? null : toDate(seen.at),
  pagesSeenByAccountId: typeof seen?.by === 'string' ? seen.by : null,
  pagesSeenReleaseCheck: typeof seen?.by === 'object' ? seen.by.releaseCheck : null,
});

const recordOf = (row: Row): PanelLanguageRecord => ({
  id: row.id as Id<'PanelLanguage'>,
  language: row.language,
  surface: row.surface as PanelSurface,
  state: row.state as LanguageState,
  version: row.version,
  firstPublishedAt: row.firstPublishedAt === null ? null : toInstant(row.firstPublishedAt),
  pagesSeen: pagesSeenOf(row),
  addedAt: toInstant(row.addedAt),
  updatedAt: toInstant(row.updatedAt),
});

/**
 * {@link PanelLanguageRepository} on `languages.panel_languages`, scoped by `marketId` in every
 * `where`. A change names the version it expects, so a concurrent change makes it touch no row.
 */
export class PrismaPanelLanguageRepository implements PanelLanguageRepository {
  constructor(private readonly prisma: PrismaService) {}

  async list(market: MarketContext): Promise<readonly PanelLanguageRecord[]> {
    const rows = await this.prisma.tx(market).languagesPanelLanguage.findMany({
      where: { marketId: market.marketId },
      select: SELECT,
      orderBy: [{ language: 'asc' }, { surface: 'asc' }],
    });
    return rows.map(recordOf);
  }

  async find(
    market: MarketContext,
    language: string,
    surface: PanelSurface,
  ): Promise<PanelLanguageRecord | null> {
    const row = await this.prisma.tx(market).languagesPanelLanguage.findFirst({
      where: { marketId: market.marketId, language, surface },
      select: SELECT,
    });
    return row === null ? null : recordOf(row);
  }

  async add(
    market: MarketContext,
    record: PanelLanguageRecord,
    by: DecidedBy,
  ): Promise<boolean> {
    const { accountId, order } = decidedColumns(by);
    // ON CONFLICT DO NOTHING: the admin who wrote first wins, with no error that would abort the unit.
    const inserted = await this.prisma.tx(market).languagesPanelLanguage.createMany({
      data: [
        {
          id: record.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          language: record.language,
          surface: record.surface,
          state: record.state,
          version: record.version,
          firstPublishedAt: null,
          ...pagesSeenColumns(record.pagesSeen),
          addedAt: toDate(record.addedAt),
          addedByAccountId: accountId,
          addedByOrder: order,
          updatedAt: toDate(record.updatedAt),
          updatedByAccountId: accountId,
          updatedByOrder: order,
        },
      ],
      skipDuplicates: true,
    });
    return inserted.count === 1;
  }

  async change(
    market: MarketContext,
    change: PanelLanguageChange,
    history: MarketLanguageHistoryEntry | null,
  ): Promise<boolean> {
    const { accountId, order } = decidedColumns(change.by);
    const updated = await this.prisma.tx(market).languagesPanelLanguage.updateMany({
      where: { marketId: market.marketId, id: change.id, version: change.expectedVersion },
      data: {
        state: change.state,
        version: change.expectedVersion + 1,
        firstPublishedAt: change.firstPublishedAt === null ? null : toDate(change.firstPublishedAt),
        ...pagesSeenColumns(change.pagesSeen),
        updatedAt: toDate(change.at),
        updatedByAccountId: accountId,
        updatedByOrder: order,
      },
    });
    if (updated.count !== 1) return false;
    if (history !== null) await appendLanguageHistory(this.prisma, market, history);
    return true;
  }

  async removeDrafts(market: MarketContext, language: string): Promise<void> {
    await this.prisma.tx(market).languagesPanelLanguage.deleteMany({
      where: { marketId: market.marketId, language, state: 'draft', firstPublishedAt: null },
    });
  }
}
