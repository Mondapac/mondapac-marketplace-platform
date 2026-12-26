import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  ProductRevisionHistoryPage,
  ProductRevisionHistoryReader,
  ProductRevisionHistoryRecord,
} from '../application/ports/product-revision-history.reader';
import type { RevisionKind } from '../domain/stored-revision';

const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

/**
 * {@link ProductRevisionHistoryReader} on `catalog.product_revisions` and its decision rows. Both
 * statements go through `PrismaService.tx(market)` with `marketId` at the top level of `where`;
 * the unique (market_id, product_id, revision_no) serves the page and the count.
 */
export class PrismaProductRevisionHistoryReader implements ProductRevisionHistoryReader {
  constructor(private readonly prisma: PrismaService) {}

  async page(
    market: MarketContext,
    productId: Id<'Product'>,
    below: number | null,
    limit: number,
  ): Promise<ProductRevisionHistoryPage> {
    const tx = this.prisma.tx(market);
    const where = { marketId: market.marketId, productId };
    const rows = await tx.catalogProductRevision.findMany({
      where: below === null ? where : { ...where, revisionNo: { lt: below } },
      orderBy: { revisionNo: 'desc' },
      take: Math.min(Math.max(limit, 1), 101),
      select: {
        id: true,
        revisionNo: true,
        revisionKind: true,
        authorKind: true,
        authorAccountId: true,
        actingAdminAccountId: true,
        submittedAt: true,
        sensitiveReasons: true,
        taxCategoryCode: true,
        baseRevision: { select: { taxCategoryCode: true } },
        decision: {
          select: {
            outcome: true,
            publishKind: true,
            supersededCause: true,
            reasonCode: true,
            decidedByKind: true,
            decidedByAccountId: true,
            decidedAt: true,
            taxReason: true,
          },
        },
      },
    });
    const total = await tx.catalogProductRevision.count({ where });
    const records = rows.map((row): ProductRevisionHistoryRecord => ({
      revisionId: row.id as Id<'ProductRevision'>,
      revisionNo: row.revisionNo,
      kind: row.revisionKind as RevisionKind,
      authorKind: row.authorKind as 'seller' | 'admin',
      authorAccountId: row.authorAccountId,
      actingAdminAccountId: row.actingAdminAccountId,
      submittedAt: toInstant(row.submittedAt),
      sensitiveReasons: row.sensitiveReasons,
      taxCorrection:
        row.revisionKind === 'tax-override'
          ? {
              fromTaxCode: row.baseRevision?.taxCategoryCode ?? null,
              toTaxCode: row.taxCategoryCode,
              reason: row.decision?.taxReason ?? null,
            }
          : null,
      decision:
        row.decision === null
          ? null
          : {
              outcome: row.decision.outcome as 'published' | 'changes-requested' | 'superseded',
              publishKind: row.decision.publishKind,
              supersededCause: row.decision.supersededCause,
              reasonCode: row.decision.reasonCode,
              decidedByKind: row.decision.decidedByKind as 'admin' | 'seller' | 'system',
              decidedByAccountId: row.decision.decidedByAccountId,
              decidedAt: toInstant(row.decision.decidedAt),
            },
    }));
    return { records, total };
  }
}
