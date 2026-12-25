import type { MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { CapturedPaymentsReader } from '../application/ports/captured-payments.reader';
import type { CapturedPaymentsPage, CapturedPaymentsRequest } from '../contracts/ordering.facade';

/**
 * {@link CapturedPaymentsReader} on `ordering.orders`, through its (market_id, id) key. Ids only,
 * and whether a card paid at all.
 */
export class PrismaCapturedPaymentsReader implements CapturedPaymentsReader {
  constructor(private readonly prisma: PrismaService) {}

  async capturedPayments(
    market: MarketContext,
    { window, after, limit }: CapturedPaymentsRequest,
  ): Promise<CapturedPaymentsPage> {
    const rows = await this.prisma.tx(market).orderingOrder.findMany({
      where: {
        marketId: market.marketId,
        ...(after === null ? {} : { id: { gt: after } }),
        paymentState: 'captured',
        createdAt: {
          lt: new Date(window.to.epochMilliseconds),
          ...(window.from === null ? {} : { gte: new Date(window.from.epochMilliseconds) }),
        },
      },
      orderBy: { id: 'asc' },
      take: limit + 1,
      select: { id: true, stripePaymentIntentId: true, totalAmount: true, creditAmount: true },
    });
    const page = rows.slice(0, limit);
    return {
      items: page.map((row) => ({
        orderId: row.id,
        paymentIntentId: row.stripePaymentIntentId,
        withoutCard: row.creditAmount === row.totalAmount,
      })),
      next: rows.length > limit ? (page.at(-1)?.id ?? null) : null,
    };
  }
}
