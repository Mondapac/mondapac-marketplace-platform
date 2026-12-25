import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { CustomerPushDevice } from '../../domain/customer-push';

/**
 * The devices of `notifications.customer_push_devices`. Every method runs in the caller's open unit;
 * the Market and tenant of every row come from the `MarketContext`.
 */
export interface CustomerPushDeviceRepository {
  /** The account's devices, newest first, those renewed before `since` left out. */
  ofAccount(
    market: MarketContext,
    accountId: Id<'Account'>,
    since: Temporal.Instant,
  ): Promise<readonly CustomerPushDevice[]>;

  /** The device with this address hash, whoever's it is, or null. */
  findByEndpoint(
    market: MarketContext,
    endpointHash: Uint8Array,
  ): Promise<CustomerPushDevice | null>;

  add(market: MarketContext, device: CustomerPushDevice, endpointHash: Uint8Array): Promise<void>;

  /**
   * Writes the session, sealed subscription, device and `renewedAt` of a kept row; false when it
   * was deleted since it was read.
   */
  renew(market: MarketContext, device: CustomerPushDevice): Promise<boolean>;

  /** Deletes the account's own device; false when it has none with this id. */
  remove(
    market: MarketContext,
    accountId: Id<'Account'>,
    id: Id<'CustomerPushDevice'>,
  ): Promise<boolean>;

  /** Those of these accounts with a device renewed at or after `since`. */
  accountsWithDevices(
    market: MarketContext,
    accountIds: readonly Id<'Account'>[],
    since: Temporal.Instant,
  ): Promise<ReadonlySet<Id<'Account'>>>;

  /** Deletes these devices unless one was renewed since it was read; answers how many. */
  removeSeen(
    market: MarketContext,
    seen: readonly Pick<CustomerPushDevice, 'id' | 'accountId' | 'renewedAt'>[],
  ): Promise<number>;

  /** Deletes every device of the account; answers how many. */
  removeAll(market: MarketContext, accountId: Id<'Account'>): Promise<number>;

  /** Deletes the devices renewed before `before`; answers how many. */
  purge(market: MarketContext, before: Temporal.Instant): Promise<number>;
}

export const CUSTOMER_PUSH_DEVICE_REPOSITORY = Symbol(
  'NOTIFICATIONS_CUSTOMER_PUSH_DEVICE_REPOSITORY',
);
