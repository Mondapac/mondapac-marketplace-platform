import type { Id, MarketContext, Result, Temporal } from '@mondapac/shared-kernel';
import type { PushDevice, PushMessage, PushSubscriptionData } from '../../domain/push-device';

/** A device as it was read: a delete by it spares a row that was renewed since. */
export type SeenPushDevice = Pick<PushDevice, 'id' | 'renewedAt'>;

/**
 * The devices of `notifications.push_devices`. Every method runs in the caller's open unit and
 * takes the `MarketContext` only; the Market and tenant of every row come from it.
 */
export interface PushDeviceRepository {
  /** The account's devices, newest first, those renewed before `since` left out. */
  ofAccount(
    market: MarketContext,
    accountId: Id<'Account'>,
    since: Temporal.Instant,
  ): Promise<readonly PushDevice[]>;

  /** The devices of these sellers renewed at or after `since`, latest renewed first, at most `limit`. */
  ofSellers(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
    since: Temporal.Instant,
    limit: number,
  ): Promise<readonly PushDevice[]>;

  /** The device with this address hash, whoever's it is, or null. */
  findByEndpoint(market: MarketContext, endpointHash: Uint8Array): Promise<PushDevice | null>;

  add(market: MarketContext, device: PushDevice, endpointHash: Uint8Array): Promise<void>;

  /** Writes the seller, session, sealed subscription, device and `renewedAt` of a kept row. */
  renew(market: MarketContext, device: PushDevice): Promise<void>;

  /** Deletes these devices unless one was renewed since it was read; answers how many. */
  remove(market: MarketContext, seen: readonly SeenPushDevice[]): Promise<number>;

  /** Deletes the account's own device; false when it has none with this id. */
  removeOwn(
    market: MarketContext,
    accountId: Id<'Account'>,
    id: Id<'PushDevice'>,
  ): Promise<boolean>;

  /** Notes that the push service took the notification of this event for these devices. */
  markSent(
    market: MarketContext,
    ids: readonly Id<'PushDevice'>[],
    eventId: string,
    at: Temporal.Instant,
  ): Promise<void>;

  /** Deletes the devices renewed before `before`; answers how many. */
  purge(market: MarketContext, before: Temporal.Instant): Promise<number>;
}

export const PUSH_DEVICE_REPOSITORY = Symbol('NOTIFICATIONS_PUSH_DEVICE_REPOSITORY');

/** Seals a subscription under the member's own data key, and hashes its address for look-up. */
export interface PushSubscriptionSealer {
  hashOf(endpoint: string): Uint8Array;
  seal(
    market: MarketContext,
    accountId: Id<'Account'>,
    subscription: PushSubscriptionData,
  ): Promise<Result<string, { readonly code: 'subject-key.destroyed' }>>;
  /** Null when it can never be read again: the account's key was destroyed. Throws on a fault. */
  open(
    market: MarketContext,
    accountId: Id<'Account'>,
    sealed: string,
  ): Promise<PushSubscriptionData | null>;
}

export const PUSH_SUBSCRIPTION_SEALER = Symbol('NOTIFICATIONS_PUSH_SUBSCRIPTION_SEALER');

/**
 * What became of one notification: `sent`, the push service took it; `gone`, the device can never
 * be reached (404, 410, an address no longer accepted, keys that do not encrypt), so its row goes;
 * `refused`, the service refused this request for a reason of ours (401, 403 and other 4xx), so a
 * retry would not help and the row stays; `failed`, worth another try (429, 5xx, no answer).
 */
export type PushOutcome = 'sent' | 'gone' | 'refused' | 'failed';

/** The browsers' push services. */
export interface PushTransport {
  /** The VAPID public key a browser subscribes with, or null: phone notifications are off. */
  readonly publicKey: string | null;
  /** Sends one encrypted notification. Never throws, never logs the address or a key. */
  send(subscription: PushSubscriptionData, message: PushMessage): Promise<PushOutcome>;
}

export const PUSH_TRANSPORT = Symbol('NOTIFICATIONS_PUSH_TRANSPORT');
