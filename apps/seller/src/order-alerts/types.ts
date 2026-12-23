// How the shop rings for a new order (apps/api sellers, order-alerts.controller.ts; panel sound
// design, section 5): the platform's settings, then the shop's own, then what each device chose.

import {
  RING_TONES,
  RING_VOLUMES,
  type RingTone,
  type RingVolume,
  type SoundDefaults,
} from '@mondapac/ui';
import { ORDER_VIEW_PERMISSION } from '../orders/types.ts';
import { STORE_SETTINGS_EDIT_PERMISSION } from '../store-profile/minimum-order.ts';

export const ORDER_ALERTS_HREF = '/settings/order-alerts';
export const ORDER_ALERTS_PATH = 'sellers/store-settings/order-alerts';
export const ORDER_ALERTS_HISTORY_PATH = 'sellers/store-settings/order-alerts/history';

/** Changes what the whole shop hears. */
export const ORDER_ALERTS_EDIT_PERMISSION = STORE_SETTINGS_EDIT_PERMISSION;
/** Hears the orders, so sets the sound of the device in front of them. */
export const ORDER_ALERTS_DEVICE_PERMISSION = ORDER_VIEW_PERMISSION;

/** The shop's own choices; null follows the platform. */
export interface ShopOrderAlerts {
  readonly tone: RingTone | null;
  readonly volume: RingVolume | null;
  readonly repeat: boolean | null;
  /** Whether the team's phones may be told of orders with the panel closed. */
  readonly phoneNotifications: boolean;
}

export interface OrderAlertsInForce {
  readonly tone: RingTone;
  readonly volume: RingVolume;
  readonly repeat: boolean;
  readonly firstSeconds: number;
  readonly laterSeconds: number;
  readonly silenceMinutes: number;
  readonly sellerMayTurnOff: boolean;
  /** Whether shops may open the Counter screen. */
  readonly counterScreen: boolean;
  readonly phoneNotifications: boolean;
}

export interface OrderAlertsView {
  readonly version: number;
  readonly shop: ShopOrderAlerts;
  readonly platform: OrderAlertsInForce;
  /** For a device that chose nothing itself. */
  readonly inForce: OrderAlertsInForce;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;
const isTone = (value: unknown): value is RingTone =>
  (RING_TONES as readonly unknown[]).includes(value);
const isVolume = (value: unknown): value is RingVolume =>
  (RING_VOLUMES as readonly unknown[]).includes(value);

function isInForce(value: unknown): value is OrderAlertsInForce {
  return (
    isRecord(value) &&
    isTone(value['tone']) &&
    isVolume(value['volume']) &&
    typeof value['repeat'] === 'boolean' &&
    typeof value['firstSeconds'] === 'number' &&
    typeof value['laterSeconds'] === 'number' &&
    typeof value['silenceMinutes'] === 'number' &&
    typeof value['sellerMayTurnOff'] === 'boolean' &&
    typeof value['counterScreen'] === 'boolean' &&
    typeof value['phoneNotifications'] === 'boolean'
  );
}

/** The answer checked; null when malformed. */
export function orderAlertsOf(value: unknown): OrderAlertsView | null {
  if (!isRecord(value) || !Number.isInteger(value['version'])) return null;
  const { shop, platform, inForce } = value;
  if (!isRecord(shop) || !isInForce(platform) || !isInForce(inForce)) return null;
  const { tone, volume, repeat, phoneNotifications } = shop;
  if (tone !== null && !isTone(tone)) return null;
  if (volume !== null && !isVolume(volume)) return null;
  if (repeat !== null && typeof repeat !== 'boolean') return null;
  if (typeof phoneNotifications !== 'boolean') return null;
  return {
    version: value['version'] as number,
    shop: { tone, volume, repeat, phoneNotifications },
    platform,
    inForce,
  };
}

/** What every device of the shop falls back to, as the panel's ring keeps it. */
export function soundDefaultsOf({ sellerMayTurnOff, ...rest }: OrderAlertsInForce): SoundDefaults {
  return {
    tone: rest.tone,
    volume: rest.volume,
    repeat: rest.repeat,
    mayTurnOff: sellerMayTurnOff,
    firstSeconds: rest.firstSeconds,
    laterSeconds: rest.laterSeconds,
    silenceMinutes: rest.silenceMinutes,
  };
}
