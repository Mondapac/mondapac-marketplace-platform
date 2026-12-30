import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext, MarketId } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { StaleAggregateError } from '../../../platform/unit-of-work/errors';
import type { ProductRepository } from '../application/ports/product.repository';
import {
  Product,
  formatProductCode,
  type ProductScope,
  type ProductStatus,
  type VariantRecord,
  type VariantState,
} from '../domain/product';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const orNull = (date: Date | null): Temporal.Instant | null =>
  date === null ? null : toInstant(date);

type ProductRow = Prisma.CatalogProductGetPayload<{ include: { variants: true } }>;

/** A stored product row, with its variants, as the aggregate. */
export function productFromRow(row: ProductRow): Product {
  return Product.restore({
    id: row.id as Id<'Product'>,
    marketId: row.marketId as MarketId,
    scope: row.scope as ProductScope,
    ownerSellerId: row.ownerSellerId as Id<'Seller'> | null,
    createdBySellerId: row.createdBySellerId as Id<'Seller'> | null,
    typeCode: row.typeCode,
    variantModel: row.variantModel as 'single' | 'options',
    familyCode: row.familyCode,
    productCode: row.productCode,
    status: row.status as ProductStatus,
    discardedAt: orNull(row.discardedAt),
    withdrawnAt: orNull(row.withdrawnAt),
    retiredAt: orNull(row.retiredAt),
    pausedAt: orNull(row.pausedAt),
    pausedByAccountId: row.pausedByAccountId as Id<'Account'> | null,
    ownBrand: row.ownBrand,
    lastChangedAt: toInstant(row.lastChangedAt),
    version: row.version,
    createdAt: toInstant(row.createdAt),
    publishedRevisionId: row.publishedRevisionId as Id<'ProductRevision'> | null,
    pendingRevisionId: row.pendingRevisionId as Id<'ProductRevision'> | null,
    pendingSubmittedAt: orNull(row.pendingSubmittedAt),
    variants: row.variants.map((variant): VariantRecord => ({
      id: variant.id as Id<'Variant'>,
      variantNo: variant.variantNo,
      state: variant.state as VariantState,
      createdAt: toInstant(variant.createdAt),
      publishedAt: orNull(variant.publishedAt),
      retiredAt: orNull(variant.retiredAt),
    })),
  });
}

/**
 * {@link ProductRepository} on `catalog.products`, `product_variants` and
 * `product_code_counters`. Every statement goes through `PrismaService.tx(market)` with
 * `marketId` at the top level of `where`; writes are single statements, never nested. No row is
 * ever deleted (Q-K2): a discard is a status and a retired variant.
 */
export class PrismaProductRepository implements ProductRepository {
  constructor(private readonly prisma: PrismaService) {}

  async nextProductCode(market: MarketContext): Promise<string> {
    // The market guard refuses an upsert by id, and the counter's id is its Market, so the row is
    // ensured first (a no-op when it exists and no lock), then raised by one in a single
    // statement whose row lock lasts to the end of the unit; the value read is therefore ours.
    // The row starts at 1 (the value to hand out next), so the value taken is the one read
    // after the increment minus one.
    const tx = this.prisma.tx(market);
    await tx.catalogProductCodeCounter.createMany({
      data: [{ marketId: market.marketId, tenantId: market.tenantId, nextValue: 1n }],
      skipDuplicates: true,
    });
    await tx.catalogProductCodeCounter.updateMany({
      where: { marketId: market.marketId },
      data: { nextValue: { increment: 1n } },
    });
    const counter = await tx.catalogProductCodeCounter.findFirstOrThrow({
      where: { marketId: market.marketId },
      select: { nextValue: true },
    });
    return formatProductCode(Number(counter.nextValue - 1n));
  }

  async lockSellerProducts(market: MarketContext, sellerId: Id<'Seller'>): Promise<void> {
    await this.prisma.namedQuery(market, 'catalog.lock-seller-products', { sellerId });
  }

  async countOfSeller(market: MarketContext, sellerId: Id<'Seller'>): Promise<number> {
    return this.prisma.tx(market).catalogProduct.count({
      where: {
        marketId: market.marketId,
        scope: 'SELLER',
        ownerSellerId: sellerId,
        status: { notIn: ['discarded', 'withdrawn'] },
      },
    });
  }

  async add(market: MarketContext, product: Product): Promise<void> {
    const state = product.state;
    if (state.marketId !== market.marketId)
      throw new Error('add: the product is of another Market');
    const tx = this.prisma.tx(market);
    await tx.catalogProduct.create({
      data: {
        id: state.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        scope: state.scope,
        ownerSellerId: state.ownerSellerId,
        createdBySellerId: state.createdBySellerId,
        typeCode: state.typeCode,
        variantModel: state.variantModel,
        familyCode: state.familyCode,
        productCode: state.productCode,
        status: state.status,
        discardedAt: state.discardedAt === null ? null : toDate(state.discardedAt),
        ownBrand: state.ownBrand,
        lastChangedAt: toDate(state.lastChangedAt),
        version: state.version,
        createdAt: toDate(state.createdAt),
      },
      select: { id: true },
    });
    if (state.variants.length === 0) return;
    await tx.catalogProductVariant.createMany({
      data: state.variants.map((variant) => ({
        id: variant.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        productId: state.id,
        variantModel: state.variantModel,
        variantNo: variant.variantNo,
        state: variant.state,
        createdAt: toDate(variant.createdAt),
        publishedAt: variant.publishedAt === null ? null : toDate(variant.publishedAt),
        retiredAt: variant.retiredAt === null ? null : toDate(variant.retiredAt),
      })),
    });
  }

  async findById(market: MarketContext, id: Id<'Product'>): Promise<Product | null> {
    const row = await this.prisma.tx(market).catalogProduct.findFirst({
      where: { marketId: market.marketId, id },
      include: { variants: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } },
    });
    if (row === null) return null;
    return productFromRow(row);
  }

  async findManyByIds(
    market: MarketContext,
    ids: readonly Id<'Product'>[],
  ): Promise<readonly Product[]> {
    if (ids.length === 0) return [];
    const rows = await this.prisma.tx(market).catalogProduct.findMany({
      where: { marketId: market.marketId, id: { in: [...new Set(ids)] } },
      include: { variants: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } },
    });
    return rows.map(productFromRow);
  }

  async lockAtVersion(market: MarketContext, id: Id<'Product'>, version: number): Promise<boolean> {
    // Sets the version to itself: a row lock to the end of the unit and a version check in one
    // statement. `products` has no updated-at column and its only trigger
    // (products_type_change_guard) fires on type_code/variant_model alone, so nothing else changes
    // (the grant covers `version`, data design 7).
    const { count } = await this.prisma.tx(market).catalogProduct.updateMany({
      where: { marketId: market.marketId, id, version },
      data: { version },
    });
    return count === 1;
  }

  async save(market: MarketContext, product: Product): Promise<void> {
    const state = product.state;
    const expected = product.persistedVersion;
    if (expected === null) throw new Error('save: the product was never stored; use add');
    if (state.marketId !== market.marketId)
      throw new Error('save: the product is of another Market');
    if (state.version === expected) return;
    const tx = this.prisma.tx(market);
    // The product first: the variant guard reads the product's status when a Simple product's
    // single variant is retired with its discarded product.
    const { count } = await tx.catalogProduct.updateMany({
      where: { marketId: market.marketId, id: state.id, version: expected },
      data: {
        // Changes only with a revision-pointer move in the same statement (the guard of #709).
        familyCode: state.familyCode,
        // Change once, together, simple to configurable (Add sizes; trigger products_type_change_guard).
        typeCode: state.typeCode,
        variantModel: state.variantModel,
        status: state.status,
        discardedAt: state.discardedAt === null ? null : toDate(state.discardedAt),
        withdrawnAt: state.withdrawnAt === null ? null : toDate(state.withdrawnAt),
        retiredAt: state.retiredAt === null ? null : toDate(state.retiredAt),
        pausedAt: state.pausedAt === null ? null : toDate(state.pausedAt),
        pausedByAccountId: state.pausedByAccountId,
        ownBrand: state.ownBrand,
        lastChangedAt: toDate(state.lastChangedAt),
        version: state.version,
        publishedRevisionId: state.publishedRevisionId,
        pendingRevisionId: state.pendingRevisionId,
        pendingSubmittedAt:
          state.pendingSubmittedAt === null ? null : toDate(state.pendingSubmittedAt),
      },
    });
    if (count !== 1) throw new StaleAggregateError('product', state.id);

    const stored = new Map(
      (
        await tx.catalogProductVariant.findMany({
          where: { marketId: market.marketId, productId: state.id },
          select: { id: true, state: true },
        })
      ).map((row) => [row.id, row.state]),
    );
    const added = state.variants.filter((variant) => !stored.has(variant.id));
    if (added.length > 0) {
      await tx.catalogProductVariant.createMany({
        data: added.map((variant) => ({
          id: variant.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          productId: state.id,
          variantModel: state.variantModel,
          variantNo: variant.variantNo,
          state: variant.state,
          createdAt: toDate(variant.createdAt),
          publishedAt: variant.publishedAt === null ? null : toDate(variant.publishedAt),
          retiredAt: variant.retiredAt === null ? null : toDate(variant.retiredAt),
        })),
      });
    }
    for (const variant of state.variants) {
      if (stored.get(variant.id) === undefined || stored.get(variant.id) === variant.state)
        continue;
      await tx.catalogProductVariant.updateMany({
        where: { marketId: market.marketId, productId: state.id, id: variant.id },
        data: {
          state: variant.state,
          publishedAt: variant.publishedAt === null ? null : toDate(variant.publishedAt),
          retiredAt: variant.retiredAt === null ? null : toDate(variant.retiredAt),
        },
      });
    }
  }
}
