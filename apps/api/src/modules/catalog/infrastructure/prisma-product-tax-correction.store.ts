import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  ProductTaxCorrectionStore,
  TaxCorrectionBatch,
  TaxCorrectionItem,
  TaxCorrectionNotice,
  TaxCorrectionProduct,
} from '../application/ports/product-tax-correction.store';
import type { ProductScope } from '../domain/product';
import type {
  TaxCorrectionItemState,
  TaxCorrectionSkip,
  TaxCorrectionState,
} from '../domain/product-tax-correction';

type BatchRow = Prisma.CatalogProductTaxCorrectionGetPayload<Record<string, never>>;
type BatchId = Id<'ProductTaxCorrection'>;

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

const batchOf = (row: BatchRow): TaxCorrectionBatch => ({
  id: row.id as BatchId,
  state: row.state as TaxCorrectionState,
  reason: row.reason,
  digest: row.digest,
  createdByAccountId: row.createdByAccountId as Id<'Account'>,
  createdAt: Temporal.Instant.fromEpochMilliseconds(row.createdAt.getTime()),
  version: row.version,
});

/** The most old drafts one new draft removes; each new draft adds one, so they never pile up. */
const OLD_DRAFTS = 20;

/** {@link ProductTaxCorrectionStore} on `catalog.product_tax_corrections` and its items. */
export class PrismaProductTaxCorrectionStore implements ProductTaxCorrectionStore {
  constructor(private readonly prisma: PrismaService) {}

  async products(
    market: MarketContext,
    ids: readonly Id<'Product'>[],
  ): Promise<readonly TaxCorrectionProduct[]> {
    const rows = await this.prisma.tx(market).catalogProduct.findMany({
      where: { marketId: market.marketId, id: { in: [...ids] } },
      select: {
        id: true,
        scope: true,
        ownerSellerId: true,
        status: true,
        pendingRevisionId: true,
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
      scope: row.scope as ProductScope,
      sellerId: row.ownerSellerId as Id<'Seller'> | null,
      pending: row.pendingRevisionId !== null,
      published:
        row.status !== 'published' || row.publishedRevision === null
          ? null
          : {
              revisionId: row.publishedRevision.id as Id<'ProductRevision'>,
              taxCategoryCode: row.publishedRevision.taxCategoryCode,
              categoryId: (row.publishedRevision.categories[0]?.categoryId ??
                null) as Id<'Category'> | null,
            },
    }));
  }

  async add(
    market: MarketContext,
    batch: Parameters<ProductTaxCorrectionStore['add']>[1],
    lines: Parameters<ProductTaxCorrectionStore['add']>[2],
    expired: Temporal.Instant,
  ): Promise<void> {
    const tx = this.prisma.tx(market);
    const { marketId, tenantId } = market;
    const old = await tx.catalogProductTaxCorrection.findMany({
      where: {
        marketId,
        state: 'draft',
        OR: [
          { createdAt: { lt: toDate(expired) } },
          { createdByAccountId: batch.createdByAccountId },
        ],
      },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: OLD_DRAFTS,
    });
    for (const { id } of old) {
      // Locks the draft and voids its code: a confirmation that runs now either came first, and the
      // batch is no draft any more, or finds another version.
      const draft = { marketId, id, state: 'draft' };
      const { count } = await tx.catalogProductTaxCorrection.updateMany({
        where: draft,
        data: { version: { increment: 1 } },
      });
      if (count === 0) continue;
      await tx.catalogProductTaxCorrectionItem.deleteMany({
        where: { marketId, correctionId: id },
      });
      await tx.catalogProductTaxCorrection.deleteMany({ where: draft });
    }
    await tx.catalogProductTaxCorrection.create({
      data: {
        marketId,
        id: batch.id,
        tenantId,
        state: 'draft',
        reason: batch.reason,
        digest: batch.digest,
        createdByAccountId: batch.createdByAccountId,
        createdAt: toDate(batch.createdAt),
        version: 1,
      },
      select: { id: true },
    });
    await tx.catalogProductTaxCorrectionItem.createMany({
      data: lines.map((line) => ({
        marketId,
        tenantId,
        correctionId: batch.id,
        productId: line.productId,
        sellerId: line.sellerId,
        fromRevisionId: line.fromRevisionId,
        fromTaxCode: line.fromTaxCode,
        toTaxCode: line.toTaxCode,
        categoryTaxCode: line.categoryTaxCode,
        state: 'waiting',
      })),
    });
  }

  async find(market: MarketContext, id: BatchId): Promise<TaxCorrectionBatch | null> {
    const row = await this.prisma
      .tx(market)
      .catalogProductTaxCorrection.findFirst({ where: { marketId: market.marketId, id } });
    return row === null ? null : batchOf(row);
  }

  async items(market: MarketContext, id: BatchId): Promise<readonly TaxCorrectionItem[]> {
    const rows = await this.prisma.tx(market).catalogProductTaxCorrectionItem.findMany({
      where: { marketId: market.marketId, correctionId: id },
      orderBy: { productId: 'asc' },
    });
    return rows.map((row) => ({
      productId: row.productId as Id<'Product'>,
      sellerId: row.sellerId as Id<'Seller'>,
      fromRevisionId: row.fromRevisionId as Id<'ProductRevision'>,
      fromTaxCode: row.fromTaxCode,
      toTaxCode: row.toTaxCode,
      categoryTaxCode: row.categoryTaxCode,
      state: row.state as TaxCorrectionItemState,
      skip: row.skipCode as TaxCorrectionSkip | null,
    }));
  }

  async confirm(
    market: MarketContext,
    batch: Pick<TaxCorrectionBatch, 'id' | 'version'>,
    now: Temporal.Instant,
  ): Promise<boolean> {
    const { count } = await this.prisma.tx(market).catalogProductTaxCorrection.updateMany({
      where: { marketId: market.marketId, ...batch, state: 'draft' },
      data: { state: 'queued', confirmedAt: toDate(now), version: batch.version + 1 },
    });
    return count === 1;
  }

  async claim(
    market: MarketContext,
    holder: string,
    now: Temporal.Instant,
    leaseUntil: Temporal.Instant,
  ): Promise<TaxCorrectionBatch | null> {
    const tx = this.prisma.tx(market);
    const { marketId } = market;
    const open = {
      marketId,
      OR: [{ state: 'queued' }, { state: 'running', leaseExpiresAt: { lte: toDate(now) } }],
    };
    const due = await tx.catalogProductTaxCorrection.findFirst({
      where: open,
      orderBy: [{ confirmedAt: 'asc' }, { id: 'asc' }],
    });
    if (due === null) return null;
    // Conditional on the version read, so of two runners one updates the row, and on being open still:
    // its holder may have renewed the lease in between.
    const version = due.version + 1;
    const { count } = await tx.catalogProductTaxCorrection.updateMany({
      where: { ...open, id: due.id, version: due.version },
      data: {
        state: 'running',
        leaseHolder: holder,
        leaseExpiresAt: toDate(leaseUntil),
        version,
      },
    });
    return count === 1 ? { ...batchOf(due), state: 'running', version } : null;
  }

  async renew(
    market: MarketContext,
    id: BatchId,
    holder: string,
    leaseUntil: Temporal.Instant,
  ): Promise<boolean> {
    const { count } = await this.prisma.tx(market).catalogProductTaxCorrection.updateMany({
      where: { marketId: market.marketId, id, state: 'running', leaseHolder: holder },
      data: { leaseExpiresAt: toDate(leaseUntil) },
    });
    return count === 1;
  }

  async settle(
    market: MarketContext,
    id: BatchId,
    productId: Id<'Product'>,
    outcome: Parameters<ProductTaxCorrectionStore['settle']>[3],
    now: Temporal.Instant,
  ): Promise<boolean> {
    const { count } = await this.prisma.tx(market).catalogProductTaxCorrectionItem.updateMany({
      where: { marketId: market.marketId, correctionId: id, productId, state: 'waiting' },
      data: {
        state: outcome.state,
        skipCode: outcome.state === 'skipped' ? outcome.skip : null,
        revisionId: outcome.state === 'corrected' ? outcome.revisionId : null,
        handledAt: toDate(now),
      },
    });
    return count === 1;
  }

  async attemptFailed(
    market: MarketContext,
    id: BatchId,
    productId: Id<'Product'>,
    attempts: number,
    now: Temporal.Instant,
  ): Promise<boolean> {
    const tx = this.prisma.tx(market);
    const where = { marketId: market.marketId, correctionId: id, productId, state: 'waiting' };
    await tx.catalogProductTaxCorrectionItem.updateMany({
      where,
      data: { attempts: { increment: 1 } },
    });
    const { count } = await tx.catalogProductTaxCorrectionItem.updateMany({
      where: { ...where, attempts: { gte: attempts } },
      data: { state: 'failed', handledAt: toDate(now) },
    });
    return count === 1;
  }

  async dueNotice(
    market: MarketContext,
    id: BatchId,
    locale: string,
    now: Temporal.Instant,
  ): Promise<TaxCorrectionNotice | null> {
    const tx = this.prisma.tx(market);
    const open = this.#openNotice(market, id);
    const first = await tx.catalogProductTaxCorrectionItem.findFirst({
      where: {
        ...open,
        OR: [{ noticeNextAttemptAt: null }, { noticeNextAttemptAt: { lte: toDate(now) } }],
      },
      select: { sellerId: true, noticeAttempts: true },
      orderBy: { productId: 'asc' },
    });
    if (first === null) return null;
    const rows = await tx.catalogProductTaxCorrectionItem.findMany({
      where: { ...open, sellerId: first.sellerId },
      select: {
        fromTaxCode: true,
        toTaxCode: true,
        product: { select: { productCode: true } },
        revision: { select: { texts: { where: { locale }, select: { name: true } } } },
      },
      orderBy: { productId: 'asc' },
    });
    return {
      sellerId: first.sellerId as Id<'Seller'>,
      attempts: first.noticeAttempts,
      products: rows.map((row) => ({
        productCode: row.product.productCode,
        name: row.revision?.texts[0]?.name ?? null,
        fromTaxCode: row.fromTaxCode,
        toTaxCode: row.toTaxCode,
      })),
    };
  }

  async hasOpenNotices(market: MarketContext, id: BatchId): Promise<boolean> {
    const row = await this.prisma.tx(market).catalogProductTaxCorrectionItem.findFirst({
      where: this.#openNotice(market, id),
      select: { productId: true },
    });
    return row !== null;
  }

  async noticeSettled(
    market: MarketContext,
    id: BatchId,
    sellerId: Id<'Seller'>,
    outcome: Parameters<ProductTaxCorrectionStore['noticeSettled']>[3],
    now: Temporal.Instant,
  ): Promise<void> {
    await this.prisma.tx(market).catalogProductTaxCorrectionItem.updateMany({
      where: { ...this.#openNotice(market, id), sellerId },
      data: outcome.sent
        ? { sellerNotifiedAt: toDate(now), noticeNextAttemptAt: null }
        : {
            noticeAttempts: outcome.attempts,
            noticeNextAttemptAt:
              outcome.nextAttemptAt === null ? null : toDate(outcome.nextAttemptAt),
            noticeFailedAt: outcome.nextAttemptAt === null ? toDate(now) : null,
          },
    });
  }

  async finish(
    market: MarketContext,
    id: BatchId,
    holder: string,
    now: Temporal.Instant,
  ): Promise<boolean> {
    const { count } = await this.prisma.tx(market).catalogProductTaxCorrection.updateMany({
      where: { marketId: market.marketId, id, state: 'running', leaseHolder: holder },
      data: {
        state: 'done',
        finishedAt: toDate(now),
        leaseHolder: null,
        leaseExpiresAt: null,
        version: { increment: 1 },
      },
    });
    return count === 1;
  }

  /** The corrected products of a batch whose seller's mail is neither sent nor given up. */
  #openNotice(market: MarketContext, id: BatchId) {
    return {
      marketId: market.marketId,
      correctionId: id,
      state: 'corrected',
      sellerNotifiedAt: null,
      noticeFailedAt: null,
    } satisfies Prisma.CatalogProductTaxCorrectionItemWhereInput;
  }
}
