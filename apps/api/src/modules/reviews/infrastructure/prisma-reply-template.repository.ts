import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  ReplyTemplateRecord,
  ReplyTemplateRepository,
} from '../application/ports/reply-template.repository';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const fromDate = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

interface Row {
  readonly id: string;
  readonly sellerId: string;
  readonly name: string;
  readonly body: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

const toRecord = (row: Row): ReplyTemplateRecord => ({
  id: row.id as Id<'ReplyTemplate'>,
  sellerId: row.sellerId as Id<'Seller'>,
  name: row.name,
  body: row.body,
  createdAt: fromDate(row.createdAt),
  updatedAt: fromDate(row.updatedAt),
});

/** {@link ReplyTemplateRepository} on `reviews.reply_templates`, in the unit's transaction. */
export class PrismaReplyTemplateRepository implements ReplyTemplateRepository {
  constructor(private readonly prisma: PrismaService) {}

  async list(market: MarketContext, sellerId: Id<'Seller'>) {
    const rows = await this.prisma.tx(market).reviewsReplyTemplate.findMany({
      where: { marketId: market.marketId, sellerId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map(toRecord);
  }

  count(market: MarketContext, sellerId: Id<'Seller'>) {
    return this.prisma
      .tx(market)
      .reviewsReplyTemplate.count({ where: { marketId: market.marketId, sellerId } });
  }

  async insert(market: MarketContext, record: ReplyTemplateRecord) {
    await this.prisma.tx(market).reviewsReplyTemplate.create({
      data: {
        id: record.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        sellerId: record.sellerId,
        name: record.name,
        body: record.body,
        createdAt: toDate(record.createdAt),
        updatedAt: toDate(record.updatedAt),
      },
    });
  }

  async update(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    id: Id<'ReplyTemplate'>,
    change: { readonly name: string; readonly body: string; readonly updatedAt: Temporal.Instant },
  ) {
    const changed = await this.prisma.tx(market).reviewsReplyTemplate.updateMany({
      where: { marketId: market.marketId, sellerId, id },
      data: { name: change.name, body: change.body, updatedAt: toDate(change.updatedAt) },
    });
    if (changed.count === 0) return null;
    const row = await this.prisma.tx(market).reviewsReplyTemplate.findFirst({
      where: { marketId: market.marketId, sellerId, id },
    });
    return row === null ? null : toRecord(row);
  }

  async remove(market: MarketContext, sellerId: Id<'Seller'>, id: Id<'ReplyTemplate'>) {
    const gone = await this.prisma
      .tx(market)
      .reviewsReplyTemplate.deleteMany({ where: { marketId: market.marketId, sellerId, id } });
    return gone.count > 0;
  }
}
