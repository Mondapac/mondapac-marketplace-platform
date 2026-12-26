import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { StaleAggregateError } from '../../../platform/unit-of-work/errors';
import type {
  NewTaxAcceptance,
  ProductTaxAcceptanceStore,
  ProductTaxFacts,
} from '../application/ports/product-tax-acceptance.store';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

/** {@link ProductTaxAcceptanceStore} on `catalog.product_tax_acceptances`. */
export class PrismaProductTaxAcceptanceStore implements ProductTaxAcceptanceStore {
  constructor(private readonly prisma: PrismaService) {}

  async facts(
    market: MarketContext,
    ids: readonly Id<'Product'>[],
  ): Promise<readonly ProductTaxFacts[]> {
    if (ids.length === 0) return [];
    const { marketId } = market;
    const tx = this.prisma.tx(market);
    // The acceptances first: an approval that commits between the two reads then shows as a changed
    // product or as a stale acceptance, never as its own acceptance on the product as it was.
    const open = await tx.catalogProductTaxAcceptance.findMany({
      where: { marketId, productId: { in: [...ids] }, endedAt: null },
      select: { id: true, productId: true, taxCategoryCode: true, categoryTaxCode: true },
    });
    const acceptedOf = new Map(open.map(({ productId, ...row }) => [productId, row]));
    const rows = await tx.catalogProduct.findMany({
      where: { marketId, id: { in: [...ids] } },
      select: {
        id: true,
        status: true,
        publishedRevision: {
          select: {
            id: true,
            taxCategoryCode: true,
            categories: { where: { isPrimary: true }, select: { categoryId: true } },
          },
        },
      },
    });
    return rows.map((row) => ({
      productId: row.id as Id<'Product'>,
      published:
        row.status !== 'published' || row.publishedRevision === null
          ? null
          : {
              revisionId: row.publishedRevision.id as Id<'ProductRevision'>,
              taxCategoryCode: row.publishedRevision.taxCategoryCode,
              categoryId: (row.publishedRevision.categories[0]?.categoryId ??
                null) as Id<'Category'> | null,
            },
      accepted: (acceptedOf.get(row.id) ?? null) as ProductTaxFacts['accepted'],
    }));
  }

  async accept(
    market: MarketContext,
    acceptances: readonly NewTaxAcceptance[],
    accountId: Id<'Account'>,
    now: Temporal.Instant,
  ): Promise<void> {
    const tx = this.prisma.tx(market);
    const { marketId } = market;
    if (acceptances.length === 0) return;
    const stale = () =>
      new StaleAggregateError('product-tax-acceptance', acceptances[0]!.productId);
    const replaced = acceptances.flatMap((row) => (row.replaces === null ? [] : [row.replaces]));
    if (replaced.length > 0) {
      const { count } = await tx.catalogProductTaxAcceptance.updateMany({
        where: { marketId, id: { in: replaced }, endedAt: null },
        data: { endedAt: toDate(now), endedBy: accountId, endKind: 'replaced' },
      });
      if (count !== replaced.length) throw stale();
    }
    // Lock order: by product, whatever order the caller gave. Two units that open the same products
    // in opposite orders would deadlock; the unit of work then runs the loser again on fresh facts
    // instead of refusing it as stale.
    const ordered = [...acceptances].sort((a, b) => (a.productId < b.productId ? -1 : 1));
    // A row another unit opened since the read is left out by the partial unique index.
    const { count } = await tx.catalogProductTaxAcceptance.createMany({
      data: ordered.map((row) => ({
        marketId,
        id: row.id,
        tenantId: market.tenantId,
        productId: row.productId,
        revisionId: row.revisionId,
        taxCategoryCode: row.taxCategoryCode,
        categoryTaxCode: row.categoryTaxCode,
        reason: row.reason,
        source: row.source,
        acceptedBy: accountId,
        acceptedAt: toDate(now),
      })),
      skipDuplicates: true,
    });
    if (count !== acceptances.length) throw stale();
  }

  async reopen(
    market: MarketContext,
    ids: readonly Id<'Product'>[],
    accountId: Id<'Account'>,
    now: Temporal.Instant,
  ): Promise<ReadonlyMap<string, Id<'ProductTaxAcceptance'>>> {
    if (ids.length === 0) return new Map();
    const { marketId } = market;
    // Answered by the statement itself: only the rows this unit ended, never one that another
    // admin ended first.
    const ended = await this.prisma.tx(market).catalogProductTaxAcceptance.updateManyAndReturn({
      where: { marketId, productId: { in: [...ids] }, endedAt: null },
      data: { endedAt: toDate(now), endedBy: accountId, endKind: 'reopened' },
      select: { id: true, productId: true },
    });
    return new Map(ended.map((row) => [row.productId, row.id as Id<'ProductTaxAcceptance'>]));
  }
}
