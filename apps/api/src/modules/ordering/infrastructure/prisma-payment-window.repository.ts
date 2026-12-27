import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { PaymentWindowRepository } from '../application/ports/payment-window.repository';
import type { PaymentWindow } from '../domain/payment-window';

/** {@link PaymentWindowRepository} on `ordering.payment_window_versions`, by `marketId`. */
export class PrismaPaymentWindowRepository implements PaymentWindowRepository {
  constructor(private readonly prisma: PrismaService) {}

  async latest(market: MarketContext): Promise<PaymentWindow | null> {
    const row = await this.prisma.tx(market).orderingPaymentWindowVersion.findFirst({
      where: { marketId: market.marketId },
      orderBy: { version: 'desc' },
    });
    return row === null
      ? null
      : {
          minutes: row.minutes,
          version: row.version,
          reason: row.reason,
          changedAt: Temporal.Instant.fromEpochMilliseconds(row.changedAt.getTime()),
        };
  }

  async append(
    market: MarketContext,
    next: PaymentWindow,
    changedBy: Id<'Account'>,
  ): Promise<boolean> {
    // ON CONFLICT DO NOTHING: of two admins at once, the second writes nothing and is told so.
    const { count } = await this.prisma.tx(market).orderingPaymentWindowVersion.createMany({
      data: [
        {
          marketId: market.marketId,
          version: next.version,
          tenantId: market.tenantId,
          minutes: next.minutes,
          reason: next.reason,
          changedAt: new Date(next.changedAt.epochMilliseconds),
          changedByAccountId: changedBy,
        },
      ],
      skipDuplicates: true,
    });
    return count === 1;
  }
}
