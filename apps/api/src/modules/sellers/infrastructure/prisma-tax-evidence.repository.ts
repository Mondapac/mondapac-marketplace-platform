import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { SellersTaxEvidenceFile as Row } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { TAX_EVIDENCE_TYPES, type TaxEvidenceType } from '../domain/tax-registration-change';
import type { TaxEvidenceFile, TaxEvidenceRepository } from '../application/ports/tax-evidence';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

/** Changed files read at once while looking for ended periods. */
const PAGE = 200;

function fileOf(row: Row): TaxEvidenceFile {
  if (!(TAX_EVIDENCE_TYPES as readonly string[]).includes(row.mediaType)) {
    throw new Error('sellers.tax_evidence_files holds an invalid media_type');
  }
  return {
    id: row.id as Id<'TaxEvidenceFile'>,
    sellerId: row.sellerId as Id<'Seller'>,
    changeId: row.changeId as Id<'TaxRegistrationChange'> | null,
    objectKey: row.objectKey,
    dataKeyEnvelope: row.dataKeyEnvelope,
    storedSha256: row.storedSha256,
    mediaType: row.mediaType as TaxEvidenceType,
    byteSize: row.byteSize,
    uploadedBy: row.uploadedBy as Id<'Account'>,
    uploadedAt: toInstant(row.uploadedAt),
    purgedAt: row.purgedAt === null ? null : toInstant(row.purgedAt),
  };
}

/** {@link TaxEvidenceRepository} on `sellers.tax_evidence_files`; every read names the Market. */
export class PrismaTaxEvidenceRepository implements TaxEvidenceRepository {
  constructor(private readonly prisma: PrismaService) {}

  #files(market: MarketContext) {
    return this.prisma.tx(market).sellersTaxEvidenceFile;
  }

  async add(market: MarketContext, file: TaxEvidenceFile): Promise<void> {
    await this.#files(market).create({
      data: {
        id: file.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        sellerId: file.sellerId,
        objectKey: file.objectKey,
        dataKeyEnvelope: file.dataKeyEnvelope,
        storedSha256: Uint8Array.from(file.storedSha256),
        mediaType: file.mediaType,
        byteSize: file.byteSize,
        uploadedBy: file.uploadedBy,
        uploadedAt: toDate(file.uploadedAt),
      },
      select: { id: true },
    });
  }

  async find(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    ids: readonly Id<'TaxEvidenceFile'>[],
  ): Promise<readonly TaxEvidenceFile[]> {
    const rows = await this.#files(market).findMany({
      where: { marketId: market.marketId, sellerId, id: { in: [...ids] } },
    });
    return rows.map(fileOf);
  }

  async ofChanges(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    changeIds: readonly Id<'TaxRegistrationChange'>[],
  ): Promise<readonly TaxEvidenceFile[]> {
    if (changeIds.length === 0) return [];
    const rows = await this.#files(market).findMany({
      where: { marketId: market.marketId, sellerId, changeId: { in: [...changeIds] } },
      orderBy: { id: 'asc' },
    });
    return rows.map(fileOf);
  }

  async attach(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    ids: readonly Id<'TaxEvidenceFile'>[],
    accountId: Id<'Account'>,
    changeId: Id<'TaxRegistrationChange'>,
  ): Promise<number> {
    const { count } = await this.#files(market).updateMany({
      where: {
        marketId: market.marketId,
        sellerId,
        id: { in: [...ids] },
        uploadedBy: accountId,
        changeId: null,
      },
      data: { changeId },
    });
    return count;
  }

  async removeUnused(market: MarketContext, id: Id<'TaxEvidenceFile'>): Promise<boolean> {
    const { count } = await this.#files(market).deleteMany({
      where: { marketId: market.marketId, id, changeId: null },
    });
    return count === 1;
  }

  async unusedBefore(
    market: MarketContext,
    before: Temporal.Instant,
    limit: number,
  ): Promise<readonly TaxEvidenceFile[]> {
    const rows = await this.#files(market).findMany({
      where: { marketId: market.marketId, changeId: null, uploadedAt: { lt: toDate(before) } },
      orderBy: { uploadedAt: 'asc' },
      take: limit,
    });
    return rows.map(fileOf);
  }

  async endedBefore(
    market: MarketContext,
    before: Temporal.Instant,
    limit: number,
  ): Promise<readonly TaxEvidenceFile[]> {
    const { marketId } = market;
    const cutoff = toDate(before);
    const found: TaxEvidenceFile[] = [];
    // An old change is the first sieve; it only keeps a file longer when the change came after its
    // period's end. A period still in force stays in it for years, hence the walk by id.
    for (let after: string | null = null; found.length < limit;) {
      const rows: (Row & { change: { periodId: string } | null })[] = await this.#files(
        market,
      ).findMany({
        where: {
          marketId,
          purgedAt: null,
          change: { is: { createdAt: { lt: cutoff } } },
          ...(after === null ? {} : { id: { gt: after } }),
        },
        include: { change: { select: { periodId: true } } },
        orderBy: { id: 'asc' },
        take: PAGE,
      });
      if (rows.length === 0) break;
      const periods = await this.prisma.tx(market).sellersTaxRegistrationPeriod.findMany({
        where: { marketId, id: { in: [...new Set(rows.map((row) => row.change!.periodId))] } },
        select: { id: true, validTo: true, replacedAt: true },
      });
      const endOf = new Map(periods.map((p) => [p.id, p.replacedAt ?? p.validTo]));
      for (const row of rows) {
        const { periodId } = row.change!;
        const end = endOf.get(periodId);
        // No such period: a confirmed application that was never approved.
        if (end === undefined || (end !== null && end < cutoff)) found.push(fileOf(row));
      }
      after = rows.at(-1)!.id;
      if (rows.length < PAGE) break;
    }
    return found.slice(0, limit);
  }

  async markPurged(
    market: MarketContext,
    id: Id<'TaxEvidenceFile'>,
    at: Temporal.Instant,
  ): Promise<boolean> {
    const { count } = await this.#files(market).updateMany({
      where: { marketId: market.marketId, id, purgedAt: null },
      data: { purgedAt: toDate(at) },
    });
    return count === 1;
  }
}
