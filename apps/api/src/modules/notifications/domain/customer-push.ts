import type { Id, Temporal } from '@mondapac/shared-kernel';

// Marketing notifications on a customer's phone or computer (marketing plan PR 5.5): what is kept of
// a device. Which push addresses are accepted is shared with the sellers' phones (push-device.ts).

/** The most devices one customer may turn on in a Market; the next one is refused. */
export const CUSTOMER_PUSH_DEVICES_PER_ACCOUNT = 10;

/** A device leaves this many days after the site was last opened on it: buyers come less often. */
export const CUSTOMER_PUSH_DEVICE_DAYS = 90;

/** A device a customer turned notifications on for. `sealed` needs the customer's own key. */
export interface CustomerPushDevice {
  readonly id: Id<'CustomerPushDevice'>;
  readonly accountId: Id<'Account'>;
  /** The session it was turned on, or last confirmed, with. */
  readonly sessionId: Id<'Session'>;
  readonly sealed: string;
  /** `chrome.android`; null when unknown. */
  readonly device: string | null;
  readonly createdAt: Temporal.Instant;
  readonly renewedAt: Temporal.Instant;
}
