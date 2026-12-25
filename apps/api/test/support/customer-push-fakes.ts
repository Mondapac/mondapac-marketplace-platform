import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { CustomerPushDeviceRepository } from '../../src/modules/notifications/application/ports/customer-push-devices';
import type { CustomerPushDevice } from '../../src/modules/notifications/domain/customer-push';

/** The customers' devices in memory, scoped to the Market as the table is. */
export class MemoryCustomerPushDevices implements CustomerPushDeviceRepository {
  rows: { market: string; hash: string; device: CustomerPushDevice }[] = [];
  private of(market: MarketContext) {
    return this.rows.filter((row) => row.market === market.marketId);
  }
  private drop(gone: (row: (typeof this.rows)[0]) => boolean) {
    const before = this.rows.length;
    this.rows = this.rows.filter((row) => !gone(row));
    return before - this.rows.length;
  }
  ofAccount(market: MarketContext, accountId: Id<'Account'>, since: Temporal.Instant) {
    const devices = this.of(market).map((row) => row.device);
    return Promise.resolve(
      devices
        .filter((one) => one.accountId === accountId)
        .filter((one) => Temporal.Instant.compare(one.renewedAt, since) >= 0)
        .reverse(),
    );
  }
  findByEndpoint(market: MarketContext, hash: Uint8Array) {
    const row = this.of(market).find((one) => one.hash === Buffer.from(hash).toString('hex'));
    return Promise.resolve(row?.device ?? null);
  }
  add(market: MarketContext, device: CustomerPushDevice, hash: Uint8Array) {
    this.rows.push({ market: market.marketId, hash: Buffer.from(hash).toString('hex'), device });
    return Promise.resolve();
  }
  renew(market: MarketContext, device: CustomerPushDevice) {
    const found = this.of(market).some((row) => row.device.id === device.id);
    this.rows = this.rows.map((row) =>
      row.market === market.marketId && row.device.id === device.id ? { ...row, device } : row,
    );
    return Promise.resolve(found);
  }
  remove(market: MarketContext, accountId: Id<'Account'>, deviceId: Id<'CustomerPushDevice'>) {
    const gone = this.drop(
      ({ market: on, device }) =>
        on === market.marketId && device.id === deviceId && device.accountId === accountId,
    );
    return Promise.resolve(gone > 0);
  }
  removeAll(market: MarketContext, accountId: Id<'Account'>) {
    const own = ({ market: on, device }: (typeof this.rows)[0]) =>
      on === market.marketId && device.accountId === accountId;
    return Promise.resolve(this.drop(own));
  }
  purge(market: MarketContext, before: Temporal.Instant) {
    const old = ({ market: on, device }: (typeof this.rows)[0]) =>
      on === market.marketId && Temporal.Instant.compare(device.renewedAt, before) < 0;
    return Promise.resolve(this.drop(old));
  }
  accountsWithDevices(
    market: MarketContext,
    accountIds: readonly Id<'Account'>[],
    since: Temporal.Instant,
  ) {
    const kept = this.of(market)
      .map((row) => row.device)
      .filter((one) => Temporal.Instant.compare(one.renewedAt, since) >= 0)
      .map((one) => one.accountId);
    return Promise.resolve(new Set(accountIds.filter((one) => kept.includes(one))));
  }
  removeSeen(
    market: MarketContext,
    seen: readonly Pick<CustomerPushDevice, 'id' | 'accountId' | 'renewedAt'>[],
  ) {
    return Promise.resolve(
      this.drop(
        ({ market: on, device }) =>
          on === market.marketId &&
          seen.some(
            (one) =>
              one.id === device.id &&
              one.accountId === device.accountId &&
              one.renewedAt.equals(device.renewedAt),
          ),
      ),
    );
  }
}
