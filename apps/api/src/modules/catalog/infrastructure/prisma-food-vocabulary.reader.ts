import type { MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { FoodVocabularyReader } from '../application/ports/food-vocabulary.reader';
import type { VocabularyOption } from '../domain/food-vocabulary';

/** {@link FoodVocabularyReader} over the attribute definition tables (catalog data design 3.5). */
export class PrismaFoodVocabularyReader implements FoodVocabularyReader {
  constructor(private readonly prisma: PrismaService) {}

  async publishedOptions(
    market: MarketContext,
    codes: readonly string[],
  ): Promise<ReadonlyMap<string, readonly VocabularyOption[]>> {
    const rows = await this.prisma.tx(market).catalogAttributeDefinition.findMany({
      where: { marketId: market.marketId, code: { in: [...codes] }, status: 'active' },
      select: {
        code: true,
        publishedRevision: {
          select: {
            options: {
              select: {
                optionCode: true,
                labels: true,
                active: true,
                position: true,
                mergedInto: true,
              },
            },
          },
        },
      },
    });
    const answer = new Map<string, readonly VocabularyOption[]>();
    for (const row of rows) {
      const revision = row.publishedRevision;
      if (revision === null) continue;
      answer.set(
        row.code,
        revision.options.map((option) => ({
          code: option.optionCode,
          labels: isRecord(option.labels) ? option.labels : {},
          active: option.active,
          position: option.position,
          mergedInto: option.mergedInto,
        })),
      );
    }
    return answer;
  }
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
