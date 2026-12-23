import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { PushDeliveryRepository } from '../application/ports/push-delivery.repository';
import type { PushCounts, PushDeliveryReason } from '../domain/push-delivery-health';
import type { PushService } from '../domain/push-device';

const instant = (date: Date) => Temporal.Instant.fromEpochMilliseconds(date.getTime());
const date = (at: Temporal.Instant) => new Date(at.epochMilliseconds);

/** {@link PushDeliveryRepository}, scoped by `marketId`. */
export class PrismaPushDeliveryRepository implements PushDeliveryRepository {
  constructor(private readonly prisma: PrismaService) {}

  async add(
    market: MarketContext,
    slot: Temporal.Instant,
    counts: ReadonlyMap<PushService, PushCounts>,
  ) {
    const table = this.prisma.tx(market).notificationsPushDeliveryCount;
    const { marketId, tenantId } = market;
    // Always in one order, so two sends never wait for each other's rows.
    const services = [...counts].sort(([a], [b]) => (a < b ? -1 : 1));
    // The rows first, at zero, then the additions: two sends that open a slot together both count.
    await table.createMany({
      data: services.map(([service]) => ({ marketId, tenantId, slot: date(slot), service })),
      skipDuplicates: true,
    });
    for (const [service, { sent, gone, refused, failed }] of services) {
      await table.updateMany({
        where: { marketId, slot: date(slot), service },
        data: {
          sent: { increment: sent },
          gone: { increment: gone },
          refused: { increment: refused },
          failed: { increment: failed },
        },
      });
    }
  }

  async slots(market: MarketContext, since: Temporal.Instant) {
    const rows = await this.prisma.tx(market).notificationsPushDeliveryCount.findMany({
      where: { marketId: market.marketId, slot: { gte: date(since) } },
      orderBy: [{ slot: 'asc' }, { service: 'asc' }],
    });
    return rows.map(({ service, slot, sent, gone, refused, failed }) => ({
      service: service as PushService,
      slot: instant(slot),
      sent,
      gone,
      refused,
      failed,
    }));
  }

  async purge(market: MarketContext, before: Temporal.Instant) {
    const { count } = await this.prisma.tx(market).notificationsPushDeliveryCount.deleteMany({
      where: { marketId: market.marketId, slot: { lt: date(before) } },
    });
    return count;
  }

  async openAlerts(market: MarketContext) {
    const rows = await this.prisma.tx(market).notificationsPushDeliveryAlert.findMany({
      where: { marketId: market.marketId, clearedAt: null },
    });
    return rows.map(({ service, reason, raisedAt, noticedAt }) => ({
      service: service as PushService,
      reason: reason as PushDeliveryReason,
      raisedAt: instant(raisedAt),
      noticedAt: noticedAt === null ? null : instant(noticedAt),
    }));
  }

  async raise(
    market: MarketContext,
    id: Id<'PushDeliveryAlert'>,
    service: PushService,
    reason: PushDeliveryReason,
    at: Temporal.Instant,
  ) {
    const { marketId, tenantId } = market;
    // The partial unique index on open alerts makes a second one a skipped duplicate.
    const { count } = await this.prisma.tx(market).notificationsPushDeliveryAlert.createMany({
      data: [{ marketId, id, tenantId, service, reason, raisedAt: date(at) }],
      skipDuplicates: true,
    });
    return count === 1;
  }

  async lastNotice(market: MarketContext, service: PushService, reason: PushDeliveryReason) {
    const row = await this.prisma.tx(market).notificationsPushDeliveryAlert.findFirst({
      where: { marketId: market.marketId, service, reason, noticedAt: { not: null } },
      orderBy: { noticedAt: 'desc' },
      select: { noticedAt: true },
    });
    return row?.noticedAt ? instant(row.noticedAt) : null;
  }

  async markNoticed(market: MarketContext, service: PushService, at: Temporal.Instant) {
    const { count } = await this.prisma.tx(market).notificationsPushDeliveryAlert.updateMany({
      where: { marketId: market.marketId, service, clearedAt: null, noticedAt: null },
      data: { noticedAt: date(at) },
    });
    return count > 0;
  }

  async clear(market: MarketContext, service: PushService, at: Temporal.Instant) {
    const { count } = await this.prisma.tx(market).notificationsPushDeliveryAlert.updateMany({
      where: { marketId: market.marketId, service, clearedAt: null },
      data: { clearedAt: date(at) },
    });
    return count > 0;
  }
}
