import type { MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  PayoutAccountReminder,
  PayoutAccountReminderStore,
} from '../application/ports/payout-account-reminder-store';

const dayOf = (day: Temporal.PlainDate): Date => new Date(`${day.toString()}T00:00:00.000Z`);

/** `payments.payout_account_reminders` through the unit of work's transaction. */
export class PrismaPayoutAccountReminderStore implements PayoutAccountReminderStore {
  constructor(private readonly prisma: PrismaService) {}

  async insert(market: MarketContext, reminder: PayoutAccountReminder): Promise<boolean> {
    const stored = await this.prisma.tx(market).paymentsPayoutAccountReminder.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          id: reminder.id,
          sellerId: reminder.sellerId,
          sentOn: dayOf(reminder.sentOn),
          sentAt: new Date(reminder.sentAt.epochMilliseconds),
          sentBy: reminder.sentBy,
        },
      ],
      skipDuplicates: true,
    });
    return stored.count === 1;
  }

  async remindedOn(
    market: MarketContext,
    sellerIds: readonly string[],
    day: Temporal.PlainDate,
  ): Promise<ReadonlySet<string>> {
    if (sellerIds.length === 0) return new Set();
    const rows = await this.prisma.tx(market).paymentsPayoutAccountReminder.findMany({
      where: { marketId: market.marketId, sellerId: { in: [...sellerIds] }, sentOn: dayOf(day) },
      select: { sellerId: true },
    });
    return new Set(rows.map((row) => row.sellerId));
  }
}
