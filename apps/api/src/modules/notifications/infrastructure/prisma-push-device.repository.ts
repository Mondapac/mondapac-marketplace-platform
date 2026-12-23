import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { NotificationsPushDevice } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { PushDeviceRepository, SeenPushDevice } from '../application/ports/push-devices';
import type { PushDevice } from '../domain/push-device';

const instant = (date: Date) => Temporal.Instant.fromEpochMilliseconds(date.getTime());
const date = (at: Temporal.Instant) => new Date(at.epochMilliseconds);

const deviceOfRow = (row: NotificationsPushDevice): PushDevice => ({
  id: row.id as Id<'PushDevice'>,
  accountId: row.accountId as Id<'Account'>,
  sellerId: row.sellerId as Id<'Seller'>,
  sessionId: row.sessionId as Id<'Session'>,
  sealed: row.subscriptionCipher,
  device: row.device,
  createdAt: instant(row.createdAt),
  renewedAt: instant(row.renewedAt),
  lastSentAt: row.lastSentAt === null ? null : instant(row.lastSentAt),
  lastEventId: row.lastEventId,
});

/** {@link PushDeviceRepository} on `notifications.push_devices`, scoped by `marketId`. */
export class PrismaPushDeviceRepository implements PushDeviceRepository {
  constructor(private readonly prisma: PrismaService) {}

  async ofAccount(market: MarketContext, accountId: Id<'Account'>, since: Temporal.Instant) {
    const rows = await this.prisma.tx(market).notificationsPushDevice.findMany({
      where: { marketId: market.marketId, accountId, renewedAt: { gte: date(since) } },
      orderBy: { id: 'desc' },
    });
    return rows.map(deviceOfRow);
  }

  async ofSellers(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
    since: Temporal.Instant,
    limit: number,
  ) {
    const rows = await this.prisma.tx(market).notificationsPushDevice.findMany({
      where: {
        marketId: market.marketId,
        sellerId: { in: [...sellerIds] },
        renewedAt: { gte: date(since) },
      },
      orderBy: [{ renewedAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map(deviceOfRow);
  }

  async findByEndpoint(market: MarketContext, endpointHash: Uint8Array) {
    const row = await this.prisma.tx(market).notificationsPushDevice.findFirst({
      where: { marketId: market.marketId, endpointHash: new Uint8Array(endpointHash) },
    });
    return row === null ? null : deviceOfRow(row);
  }

  async add(market: MarketContext, device: PushDevice, endpointHash: Uint8Array) {
    await this.prisma.tx(market).notificationsPushDevice.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          id: device.id,
          accountId: device.accountId,
          sellerId: device.sellerId,
          sessionId: device.sessionId,
          endpointHash: new Uint8Array(endpointHash),
          subscriptionCipher: device.sealed,
          device: device.device,
          createdAt: date(device.createdAt),
          renewedAt: date(device.renewedAt),
        },
      ],
    });
  }

  async renew(market: MarketContext, device: PushDevice) {
    await this.prisma.tx(market).notificationsPushDevice.updateMany({
      where: { marketId: market.marketId, id: device.id, accountId: device.accountId },
      data: {
        sellerId: device.sellerId,
        sessionId: device.sessionId,
        subscriptionCipher: device.sealed,
        device: device.device,
        renewedAt: date(device.renewedAt),
      },
    });
  }

  async remove(market: MarketContext, seen: readonly SeenPushDevice[]) {
    if (seen.length === 0) return 0;
    const deleted = await this.prisma.tx(market).notificationsPushDevice.deleteMany({
      where: {
        marketId: market.marketId,
        OR: seen.map(({ id, renewedAt }) => ({ id, renewedAt: date(renewedAt) })),
      },
    });
    return deleted.count;
  }

  async removeOwn(market: MarketContext, accountId: Id<'Account'>, id: Id<'PushDevice'>) {
    const deleted = await this.prisma.tx(market).notificationsPushDevice.deleteMany({
      where: { marketId: market.marketId, id, accountId },
    });
    return deleted.count > 0;
  }

  async markSent(
    market: MarketContext,
    ids: readonly Id<'PushDevice'>[],
    eventId: string,
    at: Temporal.Instant,
  ) {
    if (ids.length === 0) return;
    await this.prisma.tx(market).notificationsPushDevice.updateMany({
      where: { marketId: market.marketId, id: { in: [...ids] } },
      data: { lastSentAt: date(at), lastEventId: eventId },
    });
  }

  async purge(market: MarketContext, before: Temporal.Instant) {
    const deleted = await this.prisma.tx(market).notificationsPushDevice.deleteMany({
      where: { marketId: market.marketId, renewedAt: { lt: date(before) } },
    });
    return deleted.count;
  }
}
