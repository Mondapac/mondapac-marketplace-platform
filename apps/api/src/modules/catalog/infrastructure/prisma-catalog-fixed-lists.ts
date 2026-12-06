import { ok } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import type {
  FixedListCount,
  FixedListCoverageSource,
  FixedListName,
} from '../../../platform/languages/fixed-list-coverage';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';

const hasText = (texts: unknown, language: string): boolean => {
  if (typeof texts !== 'object' || texts === null || Array.isArray(texts)) return false;
  const value = (texts as Record<string, unknown>)[language];
  return typeof value === 'string' && value.trim().length > 0;
};

const SELECT_TYPES = new Set(['select', 'multi-select']);

/**
 * The catalog's fixed lists for the languages publish gate (language module build phase 10): of
 * what buyers see, how many entries have a name in the language. Active platform categories (the
 * name of the published revision), active attribute definitions (their name) and the active
 * values of their select options (the label), and active tags (topics, their name). Counts only, in
 * one read-only unit of its own.
 */
export class PrismaCatalogFixedLists implements FixedListCoverageSource {
  readonly lists: readonly FixedListName[] = [
    'categories',
    'attributes',
    'attribute-values',
    'tags',
  ];

  constructor(
    private readonly prisma: PrismaService,
    private readonly unitOfWork: UnitOfWork,
  ) {}

  async count(market: MarketContext, language: string): Promise<readonly FixedListCount[]> {
    const read = await this.unitOfWork.run(
      market,
      async () => ok(await this.read(market, language)),
      { readOnly: true },
    );
    if (!read.ok) throw new Error('catalog.fixed-lists-unreadable');
    return read.value;
  }

  private async read(market: MarketContext, language: string): Promise<FixedListCount[]> {
    const db = this.prisma.tx(market);
    const marketId = market.marketId;
    const categories = await db.catalogPlatformCategory.count({
      where: { marketId, status: 'active' },
    });
    const namedCategories = await db.catalogPlatformCategory.count({
      where: {
        marketId,
        status: 'active',
        publishedRevision: { is: { names: { some: { locale: language } } } },
      },
    });
    const definitions = await db.catalogAttributeDefinition.findMany({
      where: { marketId, status: 'active' },
      select: {
        dataType: true,
        publishedRevision: {
          select: {
            names: true,
            options: { where: { active: true }, select: { labels: true } },
          },
        },
      },
    });
    let named = 0;
    let values = 0;
    let namedValues = 0;
    for (const definition of definitions) {
      const revision = definition.publishedRevision;
      if (revision !== null && hasText(revision.names, language)) named += 1;
      if (revision === null || !SELECT_TYPES.has(definition.dataType)) continue;
      for (const option of revision.options) {
        values += 1;
        if (hasText(option.labels, language)) namedValues += 1;
      }
    }
    const tags = await db.catalogTopic.count({ where: { marketId, status: 'active' } });
    const namedTags = await db.catalogTopic.count({
      where: {
        marketId,
        status: 'active',
        terms: { some: { locale: language, position: 0 } },
      },
    });
    return [
      { list: 'categories', total: categories, translated: namedCategories },
      { list: 'attributes', total: definitions.length, translated: named },
      { list: 'attribute-values', total: values, translated: namedValues },
      { list: 'tags', total: tags, translated: namedTags },
    ];
  }
}
