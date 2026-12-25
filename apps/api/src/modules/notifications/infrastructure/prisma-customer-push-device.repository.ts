import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { NotificationsCustomerPushDevice } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { CustomerPushDeviceRepository } from '../application/ports/customer-push-devices';
import type { CustomerPushDevice } from '../domain/customer-push';

const instant = (date: Date) => Temporal.Instant.fromEpochMilliseconds(date.getTime());
const date = (at: Temporal.Instant) => new Date(at.epochMilliseconds);

const deviceOfRow = (row: NotificationsCustomerPushDevice): CustomerPushDevice => ({
  id: row.id as Id<'CustomerPushDevice'>,
  accountId: row.accountId as Id<'Account'>,
  sessionId: row.sessionId as Id<'Session'>,
  sealed: row.subscriptionCipher,
  device: row.device,
  createdAt: instant(row.createdAt),
  renewedAt: instant(row.renewedAt),
});

/** {@link CustomerPushDeviceRepository} on `notifications.customer_push_devices`, by `marketId`. */
export class PrismaCustomerPushDeviceRepository implements CustomerPushDeviceRepository {
  constructor(private readonly prisma: PrismaService) {}

  async ofAccount(market: MarketContext, accountId: Id<'Account'>, since: Temporal.Instant) {
    const rows = await this.prisma.tx(market).notificationsCustomerPushDevice.findMany({
      where: { marketId: market.marketId, accountId, renewedAt: { gte: date(since) } },
      orderBy: { id: 'desc' },
    });
    return rows.map(deviceOfRow);
  }

  async findByEndpoint(market: MarketContext, endpointHash: Uint8Array) {
    const row = await this.prisma.tx(market).notificationsCustomerPushDevice.findFirst({
      where: { marketId: market.marketId, endpointHash: new Uint8Array(endpointHash) },
    });
    return row === null ? null : deviceOfRow(row);
  }

  async add(market: MarketContext, device: CustomerPushDevice, endpointHash: Uint8Array) {
    await this.prisma.tx(market).notificationsCustomerPushDevice.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          id: device.id,
          accountId: device.accountId,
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

  async renew(market: MarketContext, device: CustomerPushDevice) {
    const renewed = await this.prisma.tx(market).notificationsCustomerPushDevice.updateMany({
      where: { marketId: market.marketId, id: device.id, accountId: device.accountId },
      data: {
        sessionId: device.sessionId,
        subscriptionCipher: device.sealed,
        device: device.device,
        renewedAt: date(device.renewedAt),
      },
    });
    return renewed.count > 0;
  }

  async remove(market: MarketContext, accountId: Id<'Account'>, id: Id<'CustomerPushDevice'>) {
    const deleted = await this.prisma.tx(market).notificationsCustomerPushDevice.deleteMany({
      where: { marketId: market.marketId, id, accountId },
    });
    return deleted.count > 0;
  }

  async accountsWithDevices(
    market: MarketContext,
    accountIds: readonly Id<'Account'>[],
    since: Temporal.Instant,
  ) {
    if (accountIds.length === 0) return new Set<Id<'Account'>>();
    const rows = await this.prisma.tx(market).notificationsCustomerPushDevice.findMany({
      where: {
        marketId: market.marketId,
        accountId: { in: [...accountIds] },
        renewedAt: { gte: date(since) },
      },
      select: { accountId: true },
    });
    return new Set(rows.map((row) => row.accountId as Id<'Account'>));
  }

  async removeSeen(
    market: MarketContext,
    seen: readonly Pick<CustomerPushDevice, 'id' | 'accountId' | 'renewedAt'>[],
  ) {
    if (seen.length === 0) return 0;
    const deleted = await this.prisma.tx(market).notificationsCustomerPushDevice.deleteMany({
      where: {
        marketId: market.marketId,
        OR: seen.map(({ id, accountId, renewedAt }) => ({
          id,
          accountId,
          renewedAt: date(renewedAt),
        })),
      },
    });
    return deleted.count;
  }

  async removeAll(market: MarketContext, accountId: Id<'Account'>) {
    const deleted = await this.prisma.tx(market).notificationsCustomerPushDevice.deleteMany({
      where: { marketId: market.marketId, accountId },
    });
    return deleted.count;
  }

  async purge(market: MarketContext, before: Temporal.Instant) {
    const deleted = await this.prisma.tx(market).notificationsCustomerPushDevice.deleteMany({
      where: { marketId: market.marketId, renewedAt: { lt: date(before) } },
    });
    return deleted.count;
  }
}
