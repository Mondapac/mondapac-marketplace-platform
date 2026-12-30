import { ok } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import type {
  FixedListCount,
  FixedListCoverageSource,
  FixedListName,
  FixedListText,
} from '../../../platform/languages/fixed-list-coverage';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';

const textIn = (texts: unknown, language: string): string | null => {
  if (typeof texts !== 'object' || texts === null || Array.isArray(texts)) return null;
  const value = (texts as Record<string, unknown>)[language];
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
};
const hasText = (texts: unknown, language: string): boolean => textIn(texts, language) !== null;

const SELECT_TYPES = new Set(['select', 'multi-select']);

/**
 * The catalog's fixed lists for the languages publish gate (language module build phase 10): of
 * what buyers see, how many entries have a name in the language. Active platform categories (the
 * name of the published revision), active attribute definitions (their name) and the active
 * values of their select options (the label), and active tags (topics, their name); and those
 * names themselves for the flag "Needs human review". Each read is one read-only unit of its own.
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

  async names(
    market: MarketContext,
    language: string,
    original: string,
  ): Promise<readonly FixedListText[]> {
    const read = await this.unitOfWork.run(
      market,
      async () => ok(await this.readNames(market, language, original)),
      { readOnly: true },
    );
    if (!read.ok) throw new Error('catalog.fixed-lists-unreadable');
    return read.value;
  }

  private async readNames(
    market: MarketContext,
    language: string,
    original: string,
  ): Promise<FixedListText[]> {
    const db = this.prisma.tx(market);
    const where = { marketId: market.marketId, status: 'active' };
    const locales = [language, original];
    const out: FixedListText[] = [];
    const add = (
      list: FixedListName,
      ref: string,
      name: string | null,
      english: string | null,
      flagKey = ref,
    ): void => {
      if (name !== null) out.push({ list, ref, flagKey, name, original: english });
    };
    const categories = await db.catalogPlatformCategory.findMany({
      where,
      orderBy: { slug: 'asc' },
      select: {
        id: true,
        slug: true,
        publishedRevision: {
          select: {
            names: { where: { locale: { in: locales } }, select: { locale: true, name: true } },
          },
        },
      },
    });
    for (const { id, slug, publishedRevision } of categories) {
      const nameIn = (locale: string) =>
        publishedRevision?.names.find((row) => row.locale === locale)?.name ?? null;
      add('categories', `category:${slug}`, nameIn(language), nameIn(original), `category:${id}`);
    }
    const definitions = await db.catalogAttributeDefinition.findMany({
      where,
      orderBy: { code: 'asc' },
      select: {
        code: true,
        dataType: true,
        publishedRevision: {
          select: {
            names: true,
            options: {
              where: { active: true },
              orderBy: { position: 'asc' },
              select: { optionCode: true, labels: true },
            },
          },
        },
      },
    });
    for (const { code, dataType, publishedRevision } of definitions) {
      if (publishedRevision === null) continue;
      const { names, options } = publishedRevision;
      add('attributes', `attribute:${code}`, textIn(names, language), textIn(names, original));
      if (!SELECT_TYPES.has(dataType)) continue;
      for (const { optionCode, labels } of options) {
        const ref = `value:${code}/${optionCode}`;
        add('attribute-values', ref, textIn(labels, language), textIn(labels, original));
      }
    }
    const tags = await db.catalogTopic.findMany({
      where,
      orderBy: { slug: 'asc' },
      select: {
        id: true,
        slug: true,
        terms: {
          where: { locale: { in: locales }, position: 0 },
          select: { locale: true, term: true },
        },
      },
    });
    for (const { id, slug, terms } of tags) {
      const termIn = (locale: string) => terms.find((row) => row.locale === locale)?.term ?? null;
      add('tags', `tag:${slug}`, termIn(language), termIn(original), `tag:${id}`);
    }
    return out;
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
