import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  BuyerOrderMailRecord,
  BuyerOrderMailRepository,
} from '../application/ports/buyer-order-mail.repository';
import type { BuyerOrderMailKind } from '../contracts/order-mails.facade';

const instant = (at: Date) => Temporal.Instant.fromEpochMilliseconds(at.getTime());

/** {@link BuyerOrderMailRepository} on `notifications.buyer_order_mails`, by `marketId`. */
export class PrismaBuyerOrderMailRepository implements BuyerOrderMailRepository {
  constructor(private readonly prisma: PrismaService) {}

  async insert(market: MarketContext, mail: BuyerOrderMailRecord): Promise<void> {
    await this.prisma.tx(market).notificationsBuyerOrderMail.create({
      data: {
        eventId: mail.eventId,
        marketId: market.marketId,
        tenantId: market.tenantId,
        orderId: mail.orderId,
        sellerOrderId: mail.sellerOrderId,
        kind: mail.kind,
        sentAt: new Date(mail.sentAt.epochMilliseconds),
      },
    });
  }

  async ofOrder(market: MarketContext, orderId: Id<'Order'>, limit: number) {
    const rows = await this.prisma.tx(market).notificationsBuyerOrderMail.findMany({
      where: { marketId: market.marketId, orderId },
      orderBy: [{ sentAt: 'asc' }, { eventId: 'asc' }],
      take: limit,
    });
    return rows.map((row) => ({
      eventId: row.eventId,
      orderId: row.orderId,
      sellerOrderId: row.sellerOrderId,
      // The CHECK keeps it to the known values.
      kind: row.kind as BuyerOrderMailKind,
      sentAt: instant(row.sentAt),
    }));
  }

  async recordedSince(market: MarketContext) {
    const first = await this.prisma.tx(market).notificationsBuyerOrderMail.findFirst({
      where: { marketId: market.marketId },
      orderBy: { sentAt: 'asc' },
      select: { sentAt: true },
    });
    return first === null ? null : instant(first.sentAt);
  }
}
