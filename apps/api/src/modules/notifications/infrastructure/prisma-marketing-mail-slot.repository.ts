import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { MarketingMailSlotRepository } from '../application/ports/marketing-mail-slot.repository';
import type { MarketingMailSlots } from '../domain/marketing-mail-limits';

const date = (at: Temporal.Instant) => new Date(at.epochMilliseconds);
const instant = (at: Date) => Temporal.Instant.fromEpochMilliseconds(at.getTime());
const columns = (slots: MarketingMailSlots) => ({
  previousAt: slots.previous === null ? null : date(slots.previous),
  latestAt: date(slots.latest),
});

/** {@link MarketingMailSlotRepository} on `notifications.marketing_mail_slots`, by `marketId`. */
export class PrismaMarketingMailSlotRepository implements MarketingMailSlotRepository {
  constructor(private readonly prisma: PrismaService) {}

  async find(market: MarketContext, accountId: Id<'Account'>) {
    const row = await this.prisma.tx(market).notificationsMarketingMailSlots.findFirst({
      where: { marketId: market.marketId, accountId },
      select: { previousAt: true, latestAt: true, version: true },
    });
    if (row === null) return null;
    return {
      previous: row.previousAt === null ? null : instant(row.previousAt),
      latest: instant(row.latestAt),
      version: row.version,
    };
  }

  async insert(market: MarketContext, accountId: Id<'Account'>, slots: MarketingMailSlots) {
    const { count } = await this.prisma.tx(market).notificationsMarketingMailSlots.createMany({
      data: [
        {
          marketId: market.marketId,
          accountId,
          tenantId: market.tenantId,
          ...columns(slots),
          version: 1,
        },
      ],
      skipDuplicates: true,
    });
    return count === 1;
  }

  async replace(
    market: MarketContext,
    accountId: Id<'Account'>,
    version: number,
    slots: MarketingMailSlots,
  ) {
    const { count } = await this.prisma.tx(market).notificationsMarketingMailSlots.updateMany({
      where: { marketId: market.marketId, accountId, version },
      data: { ...columns(slots), version: version + 1 },
    });
    return count === 1;
  }

  async remove(market: MarketContext, accountId: Id<'Account'>, version: number) {
    const { count } = await this.prisma.tx(market).notificationsMarketingMailSlots.deleteMany({
      where: { marketId: market.marketId, accountId, version },
    });
    return count === 1;
  }

  async purgeLatestBefore(market: MarketContext, cutoff: Temporal.Instant, limit: number) {
    const tx = this.prisma.tx(market);
    const expired = { marketId: market.marketId, latestAt: { lt: date(cutoff) } };
    const rows = await tx.notificationsMarketingMailSlots.findMany({
      where: expired,
      orderBy: { latestAt: 'asc' },
      take: limit,
      select: { accountId: true },
    });
    if (rows.length === 0) return 0;
    // The cutoff again: a row that got a new mail meanwhile stays.
    const { count } = await tx.notificationsMarketingMailSlots.deleteMany({
      where: { ...expired, accountId: { in: rows.map((row) => row.accountId) } },
    });
    return count;
  }
}
