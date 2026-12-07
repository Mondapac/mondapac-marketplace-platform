import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  BlockedWordRow,
  NewCategory,
  BlockedWordCategoryRecord,
  BlockedWordListVersion,
  BlockedWordRecord,
  BlockedWordRepository,
  NewStarterCategory,
} from '../application/ports/blocked-word.repository';
import type {
  BlockedWordAction,
  BlockedWordArea,
  BlockedWordSource,
} from '../domain/blocked-words';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

const ACTIONS: readonly string[] = ['refuse', 'hold', 'off'];
/** A stored action (CHECK holds it to the three); anything else reads as the safest, `refuse`. */
const action = (value: string): BlockedWordAction =>
  ACTIONS.includes(value) ? (value as BlockedWordAction) : 'refuse';

/** The stored names (CHECK: a non-empty object); string values only. */
function names(value: unknown): Readonly<Record<string, string>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}

/**
 * {@link BlockedWordRepository} on `settings.blocked_words`, `settings.blocked_word_categories` and
 * `settings.blocked_word_lists`, scoped by `marketId`.
 */
export class PrismaBlockedWordRepository implements BlockedWordRepository {
  constructor(private readonly prisma: PrismaService) {}

  async listLive(market: MarketContext): Promise<readonly BlockedWordRecord[]> {
    const rows = await this.prisma.tx(market).settingsBlockedWord.findMany({
      where: { marketId: market.marketId, removedAt: null },
      orderBy: [{ language: 'asc' }, { word: 'asc' }],
    });
    return rows.map((row) => ({
      id: row.id as Id<'ReviewsBlockedWord'>,
      language: row.language,
      word: row.word,
      categoryId: row.categoryId as Id<'BlockedWordCategory'>,
      source: (row.source === 'base' ? 'base' : 'admin') satisfies BlockedWordSource,
      note: row.note,
      addedAt: Temporal.Instant.fromEpochMilliseconds(row.addedAt.getTime()),
      addedBy: row.addedByAccountId as Id<'Account'> | null,
    }));
  }

  countLive(market: MarketContext, language: string): Promise<number> {
    return this.prisma.tx(market).settingsBlockedWord.count({
      where: { marketId: market.marketId, language, removedAt: null },
    });
  }

  async addIfAbsent(market: MarketContext, word: BlockedWordRecord): Promise<boolean> {
    // The partial unique index (one live row of a word per language) refuses a second one; the
    // caller holds the page lock, so this is the common path, not a race.
    const created = await this.prisma.tx(market).settingsBlockedWord.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          id: word.id,
          language: word.language,
          word: word.word,
          categoryId: word.categoryId,
          source: word.source,
          note: word.note,
          addedAt: toDate(word.addedAt),
          addedByAccountId: word.addedBy,
        },
      ],
      skipDuplicates: true,
    });
    return created.count === 1;
  }

  async remove(
    market: MarketContext,
    id: Id<'ReviewsBlockedWord'>,
    at: Temporal.Instant,
    by: Id<'Account'>,
  ): Promise<boolean> {
    const updated = await this.prisma.tx(market).settingsBlockedWord.updateMany({
      where: { marketId: market.marketId, id, removedAt: null },
      data: { removedAt: toDate(at), removedByAccountId: by },
    });
    return updated.count === 1;
  }

  async listAll(market: MarketContext): Promise<readonly BlockedWordRow[]> {
    const rows = await this.prisma.tx(market).settingsBlockedWord.findMany({
      where: { marketId: market.marketId },
      orderBy: [{ language: 'asc' }, { word: 'asc' }, { addedAt: 'desc' }],
    });
    return rows.map((row) => ({
      id: row.id as Id<'ReviewsBlockedWord'>,
      language: row.language,
      word: row.word,
      categoryId: row.categoryId as Id<'BlockedWordCategory'>,
      source: (row.source === 'base' ? 'base' : 'admin') satisfies BlockedWordSource,
      note: row.note,
      addedAt: Temporal.Instant.fromEpochMilliseconds(row.addedAt.getTime()),
      addedBy: row.addedByAccountId as Id<'Account'> | null,
      removedAt:
        row.removedAt === null
          ? null
          : Temporal.Instant.fromEpochMilliseconds(row.removedAt.getTime()),
    }));
  }

  async removeMany(
    market: MarketContext,
    ids: readonly Id<'ReviewsBlockedWord'>[],
    at: Temporal.Instant,
    by: Id<'Account'>,
  ): Promise<readonly Id<'ReviewsBlockedWord'>[]> {
    const tx = this.prisma.tx(market);
    const live = await tx.settingsBlockedWord.findMany({
      where: { marketId: market.marketId, id: { in: [...ids] }, removedAt: null },
      select: { id: true },
    });
    if (live.length === 0) return [];
    await tx.settingsBlockedWord.updateMany({
      where: { marketId: market.marketId, id: { in: live.map((row) => row.id) }, removedAt: null },
      data: { removedAt: toDate(at), removedByAccountId: by },
    });
    return live.map((row) => row.id as Id<'ReviewsBlockedWord'>);
  }

  async moveMany(
    market: MarketContext,
    ids: readonly Id<'ReviewsBlockedWord'>[],
    categoryId: Id<'BlockedWordCategory'>,
  ): Promise<readonly Id<'ReviewsBlockedWord'>[]> {
    const tx = this.prisma.tx(market);
    const live = await tx.settingsBlockedWord.findMany({
      where: { marketId: market.marketId, id: { in: [...ids] }, removedAt: null },
      select: { id: true },
    });
    if (live.length === 0) return [];
    await tx.settingsBlockedWord.updateMany({
      where: { marketId: market.marketId, id: { in: live.map((row) => row.id) }, removedAt: null },
      data: { categoryId },
    });
    return live.map((row) => row.id as Id<'ReviewsBlockedWord'>);
  }

  async addCategory(market: MarketContext, category: NewCategory): Promise<void> {
    await this.prisma.tx(market).settingsBlockedWordCategory.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          id: category.id,
          code: null,
          names: { ...category.names },
          catalogueAction: category.actions.catalogue,
          reviewsAction: category.actions.reviews,
          assistantAction: category.actions.assistant,
          version: 1,
          createdAt: toDate(category.at),
          createdByAccountId: category.by,
          updatedAt: toDate(category.at),
        },
      ],
    });
  }

  async changeCategory(
    market: MarketContext,
    id: Id<'BlockedWordCategory'>,
    expectedVersion: number,
    change: {
      readonly names: Readonly<Record<string, string>>;
      readonly actions: Readonly<Record<BlockedWordArea, BlockedWordAction>>;
      readonly archived: boolean;
    },
    at: Temporal.Instant,
    by: Id<'Account'>,
  ): Promise<boolean> {
    const updated = await this.prisma.tx(market).settingsBlockedWordCategory.updateMany({
      where: { marketId: market.marketId, id, version: expectedVersion },
      data: {
        names: { ...change.names },
        catalogueAction: change.actions.catalogue,
        reviewsAction: change.actions.reviews,
        assistantAction: change.actions.assistant,
        version: expectedVersion + 1,
        updatedAt: toDate(at),
        archivedAt: change.archived ? toDate(at) : null,
        archivedByAccountId: change.archived ? by : null,
      },
    });
    return updated.count === 1;
  }

  async hasBaseWords(market: MarketContext): Promise<boolean> {
    const row = await this.prisma.tx(market).settingsBlockedWord.findFirst({
      where: { marketId: market.marketId, source: 'base' },
      select: { id: true },
    });
    return row !== null;
  }

  async categories(market: MarketContext): Promise<readonly BlockedWordCategoryRecord[]> {
    const rows = await this.prisma.tx(market).settingsBlockedWordCategory.findMany({
      where: { marketId: market.marketId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map((row) => ({
      id: row.id as Id<'BlockedWordCategory'>,
      code: row.code,
      names: names(row.names),
      actions: {
        catalogue: action(row.catalogueAction),
        reviews: action(row.reviewsAction),
        assistant: action(row.assistantAction),
      },
      archived: row.archivedAt !== null,
      version: row.version,
    }));
  }

  async addStarterCategories(
    market: MarketContext,
    categories: readonly NewStarterCategory[],
  ): Promise<number> {
    if (categories.length === 0) return 0;
    // The partial unique index on (market, code) keeps one category of a code: a starter category
    // the Market has, archived or renamed, is never added again.
    const created = await this.prisma.tx(market).settingsBlockedWordCategory.createMany({
      data: categories.map((category) => ({
        marketId: market.marketId,
        tenantId: market.tenantId,
        id: category.id,
        code: category.code,
        names: { ...category.names },
        catalogueAction: category.actions.catalogue,
        reviewsAction: category.actions.reviews,
        assistantAction: category.actions.assistant,
        version: 1,
        createdAt: toDate(category.at),
        createdByAccountId: null,
        updatedAt: toDate(category.at),
      })),
      skipDuplicates: true,
    });
    return created.count;
  }

  async listVersion(market: MarketContext): Promise<BlockedWordListVersion | null> {
    const row = await this.prisma.tx(market).settingsBlockedWordList.findFirst({
      where: { marketId: market.marketId },
      select: { id: true, version: true },
    });
    return row === null ? null : { id: row.id as Id<'BlockedWordList'>, version: row.version };
  }

  async bumpListVersion(
    market: MarketContext,
    at: Temporal.Instant,
    firstId: Id<'BlockedWordList'>,
  ): Promise<BlockedWordListVersion> {
    // The caller holds the page lock: one writer at a time, so the first insert does not race.
    const tx = this.prisma.tx(market);
    const moved = await tx.settingsBlockedWordList.updateMany({
      where: { marketId: market.marketId },
      data: { version: { increment: 1 }, changedAt: toDate(at) },
    });
    if (moved.count === 0) {
      await tx.settingsBlockedWordList.createMany({
        data: [
          {
            marketId: market.marketId,
            tenantId: market.tenantId,
            id: firstId,
            version: 1,
            changedAt: toDate(at),
          },
        ],
      });
    }
    const row = await this.listVersion(market);
    if (row === null) throw new Error('settings: the blocked words list version was not written');
    return row;
  }
}
