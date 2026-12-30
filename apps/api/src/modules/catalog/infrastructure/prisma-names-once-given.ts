import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { namedEntryKey, type NamesOnceGiven } from '../application/ports/starting-names';

/** {@link NamesOnceGiven} over the insert-only revisions of categories and attributes. */
export class PrismaNamesOnceGiven implements NamesOnceGiven {
  constructor(private readonly prisma: PrismaService) {}

  async read(market: MarketContext, languages: readonly string[]): Promise<ReadonlySet<string>> {
    const tx = this.prisma.tx(market);
    const { marketId } = market;
    const found = new Set<string>();
    const names = await tx.catalogPlatformCategoryRevisionName.findMany({
      where: { marketId, locale: { in: [...languages] } },
      select: { locale: true, revision: { select: { categoryId: true } } },
    });
    for (const { locale, revision } of names) {
      const id = revision.categoryId as Id<'Category'>;
      found.add(namedEntryKey({ kind: 'category', id, language: locale }));
    }
    for (const language of languages) {
      const attributes = await tx.catalogAttributeDefinitionRevision.findMany({
        where: { marketId, names: { path: [language], not: Prisma.AnyNull } },
        select: { definitionId: true },
        distinct: ['definitionId'],
      });
      for (const { definitionId } of attributes) {
        const id = definitionId as Id<'AttributeDefinition'>;
        found.add(namedEntryKey({ kind: 'attribute', id, language }));
      }
      const values = await tx.catalogAttributeDefinitionRevisionOption.findMany({
        where: { marketId, labels: { path: [language], not: Prisma.AnyNull } },
        select: { optionCode: true, revision: { select: { definitionId: true } } },
      });
      for (const { optionCode, revision } of values) {
        const id = revision.definitionId as Id<'AttributeDefinition'>;
        found.add(namedEntryKey({ kind: 'value', id, value: optionCode, language }));
      }
    }
    return found;
  }
}
