import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { SourceRepository } from '../application/ports/source.repository';
import {
  sameSource,
  sourceIdOf,
  type AccountSource,
  type AccountSourceRecord,
  type SellerSourceRecord,
} from '../domain/source';
import { fromDate, toDate } from './instants';

const sourceOf = (kind: string, sourceId: string): AccountSource =>
  kind === 'FRIEND'
    ? { kind: 'FRIEND', accountId: sourceId as Id<'Account'> }
    : { kind: 'SELLER', sellerId: sourceId as Id<'Seller'> };

const toRecord = (row: Prisma.MarketingAccountSourceGetPayload<object>): AccountSourceRecord => ({
  accountId: row.accountId as Id<'Account'>,
  source: sourceOf(row.kind, row.sourceId),
  claimedAt: fromDate(row.claimedAt),
});

const claimOf = (record: AccountSourceRecord) => ({
  kind: record.source.kind,
  sourceId: sourceIdOf(record.source),
  claimedAt: toDate(record.claimedAt),
});

/** {@link SourceRepository} on `marketing.account_sources` and `marketing.seller_sources`. */
export class PrismaSourceRepository implements SourceRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findAccount(market: MarketContext, accountId: Id<'Account'>) {
    const row = await this.prisma.tx(market).marketingAccountSource.findFirst({
      where: { marketId: market.marketId, accountId },
    });
    return row === null ? null : toRecord(row);
  }

  async insertAccount(market: MarketContext, record: AccountSourceRecord) {
    return (await this.insertMissing(market, [record])) === 1;
  }

  async moveAccounts(market: MarketContext, records: readonly AccountSourceRecord[]) {
    const added = await this.insertMissing(market, records);
    if (added === records.length) return { added, corrected: 0 };
    const tx = this.prisma.tx(market);
    const rows = await tx.marketingAccountSource.findMany({
      where: { marketId: market.marketId, accountId: { in: records.map((r) => r.accountId) } },
    });
    const stored = new Map(rows.map((row) => [row.accountId, toRecord(row)]));
    let corrected = 0;
    for (const record of records) {
      const now = stored.get(record.accountId);
      if (
        now === undefined ||
        sameSource(now.source, record.source) ||
        now.claimedAt.epochMilliseconds <= record.claimedAt.epochMilliseconds
      ) {
        continue;
      }
      const updated = await tx.marketingAccountSource.updateMany({
        where: {
          marketId: market.marketId,
          accountId: record.accountId,
          claimedAt: { gt: toDate(record.claimedAt) },
        },
        data: claimOf(record),
      });
      corrected += updated.count;
    }
    return { added, corrected };
  }

  async findSeller(market: MarketContext, sellerId: Id<'Seller'>) {
    const row = await this.prisma.tx(market).marketingSellerSource.findFirst({
      where: { marketId: market.marketId, sellerId },
    });
    return row === null
      ? null
      : {
          sellerId,
          referringSellerId: row.sourceId as Id<'Seller'>,
          claimedAt: fromDate(row.claimedAt),
        };
  }

  async insertSeller(market: MarketContext, record: SellerSourceRecord) {
    const created = await this.prisma.tx(market).marketingSellerSource.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          sellerId: record.sellerId,
          kind: 'SELLER',
          sourceId: record.referringSellerId,
          claimedAt: toDate(record.claimedAt),
        },
      ],
      skipDuplicates: true,
    });
    return created.count === 1;
  }

  /** `ON CONFLICT DO NOTHING`: a claim in another transaction is waited for, then kept. */
  private async insertMissing(market: MarketContext, records: readonly AccountSourceRecord[]) {
    const created = await this.prisma.tx(market).marketingAccountSource.createMany({
      data: records.map((record) => ({
        marketId: market.marketId,
        tenantId: market.tenantId,
        accountId: record.accountId,
        ...claimOf(record),
      })),
      skipDuplicates: true,
    });
    return created.count;
  }
}
