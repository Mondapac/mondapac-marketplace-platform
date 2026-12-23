import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type {
  PushCounts,
  PushCountSlot,
  PushDeliveryReason,
} from '../../domain/push-delivery-health';
import type { PushService } from '../../domain/push-device';

/** An alert that is still open. */
export interface OpenPushAlert {
  readonly service: PushService;
  readonly reason: PushDeliveryReason;
  readonly raisedAt: Temporal.Instant;
  /** When the admins were told of it, or null while they were not. */
  readonly noticedAt: Temporal.Instant | null;
}

/**
 * The request counts of `notifications.push_delivery_counts` and the alerts of
 * `notifications.push_delivery_alerts`. Every method runs in the caller's open unit; the Market and
 * tenant of every row come from the `MarketContext`.
 */
export interface PushDeliveryRepository {
  /** Adds to the counts of this slot; concurrent sends add up. */
  add(
    market: MarketContext,
    slot: Temporal.Instant,
    counts: ReadonlyMap<PushService, PushCounts>,
  ): Promise<void>;
  /** The slots that began at or after `since`. */
  slots(market: MarketContext, since: Temporal.Instant): Promise<readonly PushCountSlot[]>;
  /** Deletes the slots that began before `before`; answers how many. */
  purge(market: MarketContext, before: Temporal.Instant): Promise<number>;

  openAlerts(market: MarketContext): Promise<readonly OpenPushAlert[]>;
  /** Opens an alert; false when the service has one open already. */
  raise(
    market: MarketContext,
    id: Id<'PushDeliveryAlert'>,
    service: PushService,
    reason: PushDeliveryReason,
    at: Temporal.Instant,
  ): Promise<boolean>;
  /** When the admins were last told of this service and reason, by any alert; null if never. */
  lastNotice(
    market: MarketContext,
    service: PushService,
    reason: PushDeliveryReason,
  ): Promise<Temporal.Instant | null>;
  /** Marks the service's open alert as told; false when it was already, or has none. */
  markNoticed(market: MarketContext, service: PushService, at: Temporal.Instant): Promise<boolean>;
  /** Closes the service's open alert; false when it had none. */
  clear(market: MarketContext, service: PushService, at: Temporal.Instant): Promise<boolean>;
}

export const PUSH_DELIVERY_REPOSITORY = Symbol('NOTIFICATIONS_PUSH_DELIVERY_REPOSITORY');
