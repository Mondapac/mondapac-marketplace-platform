import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  ReviewsBlockedWordRecord,
  ReviewsBlockedWordRepository,
} from '../application/ports/reviews-blocked-word.repository';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

/** {@link ReviewsBlockedWordRepository} on `settings.reviews_blocked_words`, scoped by `marketId`. */
export class PrismaReviewsBlockedWordRepository implements ReviewsBlockedWordRepository {
  constructor(private readonly prisma: PrismaService) {}

  async listLive(market: MarketContext): Promise<readonly ReviewsBlockedWordRecord[]> {
    const rows = await this.prisma.tx(market).settingsReviewsBlockedWord.findMany({
      where: { marketId: market.marketId, removedAt: null },
      orderBy: [{ language: 'asc' }, { word: 'asc' }],
    });
    return rows.map((row) => ({
      id: row.id as Id<'ReviewsBlockedWord'>,
      language: row.language,
      word: row.word,
      addedAt: Temporal.Instant.fromEpochMilliseconds(row.addedAt.getTime()),
      addedBy: row.addedByAccountId as Id<'Account'>,
    }));
  }

  countLive(market: MarketContext, language: string): Promise<number> {
    return this.prisma.tx(market).settingsReviewsBlockedWord.count({
      where: { marketId: market.marketId, language, removedAt: null },
    });
  }

  async addIfAbsent(market: MarketContext, word: ReviewsBlockedWordRecord): Promise<boolean> {
    // The partial unique index (one live row of a word per language) refuses a second one; the
    // caller holds the page lock, so this is the common path, not a race.
    const created = await this.prisma.tx(market).settingsReviewsBlockedWord.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          id: word.id,
          language: word.language,
          word: word.word,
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
    const updated = await this.prisma.tx(market).settingsReviewsBlockedWord.updateMany({
      where: { marketId: market.marketId, id, removedAt: null },
      data: { removedAt: toDate(at), removedByAccountId: by },
    });
    return updated.count === 1;
  }
}
