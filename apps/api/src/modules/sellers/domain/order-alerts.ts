// How a shop's panel rings for an order that waits (panel sound, phase 1). Order of effect: the
// platform's limits, then the shop's choices, then the device's own (kept in the browser). Pure.

export const ORDER_ALERT_TONES = ['rising', 'bell', 'phone'] as const;
export type OrderAlertTone = (typeof ORDER_ALERT_TONES)[number];
export const ORDER_ALERT_VOLUMES = ['normal', 'loud', 'maximum'] as const;
export type OrderAlertVolume = (typeof ORDER_ALERT_VOLUMES)[number];

/** A shop's own choices; null follows the platform. */
export interface ShopOrderAlerts {
  readonly tone: OrderAlertTone | null;
  readonly volume: OrderAlertVolume | null;
  /** Rings until the order is accepted or rejected; off: once per order. */
  readonly repeat: boolean | null;
  /** Whether the team's phones are told of an order, while the platform allows it at all. */
  readonly phoneNotifications: boolean;
}

export const NO_SHOP_CHOICE: ShopOrderAlerts = Object.freeze({
  tone: null,
  volume: null,
  repeat: null,
  phoneNotifications: true,
});

/** What the platform set for the Market. */
export interface PlatformOrderAlerts {
  readonly tone: OrderAlertTone;
  readonly volume: OrderAlertVolume;
  readonly repeat: boolean;
  readonly firstSeconds: number;
  readonly laterSeconds: number;
  readonly silenceMinutes: number;
  /** Whether a shop or a device may turn the order sound, or its repeating, off. */
  readonly sellerMayTurnOff: boolean;
  /** Whether shops may open the Counter screen. */
  readonly counterScreen: boolean;
  /** Whether phone notifications are open to the shops; off, no shop has them. */
  readonly phoneNotifications: boolean;
}

/** What rings in the shop on a device that chose nothing for itself. */
export type OrderAlertsInForce = PlatformOrderAlerts;

export function orderAlertsInForce(
  platform: PlatformOrderAlerts,
  shop: ShopOrderAlerts,
): OrderAlertsInForce {
  return {
    ...platform,
    tone: shop.tone ?? platform.tone,
    volume: shop.volume ?? platform.volume,
    // Where sellers may not turn it off, a shop can only turn the repeating on.
    repeat: platform.sellerMayTurnOff
      ? (shop.repeat ?? platform.repeat)
      : platform.repeat || shop.repeat === true,
    phoneNotifications: platform.phoneNotifications && shop.phoneNotifications,
  };
}

type Problem = { readonly path: string; readonly code: string };

/** The choices as sent; a page opened before a release may leave the newest one out. */
export type SentShopOrderAlerts = Omit<ShopOrderAlerts, 'phoneNotifications'> & {
  readonly phoneNotifications: boolean | undefined;
};

/** The choices as the seller sends them, or what is wrong with them. */
export function parseShopOrderAlerts(input: {
  readonly tone?: unknown;
  readonly volume?: unknown;
  readonly repeat?: unknown;
  readonly phoneNotifications?: unknown;
}): SentShopOrderAlerts | readonly Problem[] {
  const problems: Problem[] = [];
  const oneOf = <T extends string>(path: string, values: readonly T[], value: unknown) => {
    const found = values.find((candidate) => candidate === value);
    if (found === undefined && value !== null) problems.push({ path, code: 'value' });
    return found ?? null;
  };
  const tone = oneOf('tone', ORDER_ALERT_TONES, input.tone);
  const volume = oneOf('volume', ORDER_ALERT_VOLUMES, input.volume);
  const { repeat } = input;
  if (repeat !== null && typeof repeat !== 'boolean') {
    problems.push({ path: 'repeat', code: 'value' });
  }
  const { phoneNotifications } = input;
  if (phoneNotifications !== undefined && typeof phoneNotifications !== 'boolean') {
    problems.push({ path: 'phoneNotifications', code: 'value' });
  }
  return problems.length > 0
    ? problems
    : {
        tone,
        volume,
        repeat: repeat as boolean | null,
        phoneNotifications: phoneNotifications as boolean | undefined,
      };
}
