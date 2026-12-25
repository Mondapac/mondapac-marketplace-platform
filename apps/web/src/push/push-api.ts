import { call, callAs, isRecord, type ApiResult } from '../account/customer-api.ts';

// The buyer's marketing notifications on their devices (marketing plan PR 5.5): the answers of
// `notifications/me/push` (docs/modules/notifications/customer-push.md).

const PATH = 'notifications/me/push';

/** The version of the words beside the switch, sent as part of the proof of consent. */
export const PUSH_WORDING = 'phone-1';

export interface PushView {
  /** What a browser subscribes with; null while the Market has notifications off. */
  readonly publicKey: string | null;
  readonly limit: number;
  /** The ids of the buyer's devices with notifications. */
  readonly devices: readonly string[];
}

const deviceId = (value: unknown): string | undefined =>
  isRecord(value) && typeof value.id === 'string' ? value.id : undefined;

function pushViewOf(json: Record<string, unknown>): PushView | undefined {
  const { publicKey, limit, devices } = json;
  if (publicKey !== null && typeof publicKey !== 'string') return undefined;
  if (typeof limit !== 'number' || !Array.isArray(devices)) return undefined;
  const ids = devices.map(deviceId);
  return ids.every((id) => id !== undefined) ? { publicKey, limit, devices: ids } : undefined;
}

export function readPushView(): Promise<ApiResult<PushView>> {
  return call('GET', PATH, undefined, pushViewOf);
}

function browserOf(subscription: PushSubscription) {
  const { endpoint, keys } = subscription.toJSON();
  return { endpoint, keys: { p256dh: keys?.p256dh, auth: keys?.auth } };
}

/**
 * The switch was turned on: keeps this browser and records the consent, for the session whose
 * `token` the page held at the press. Answers the device's id.
 */
export function addDevice(
  subscription: PushSubscription,
  token: string,
): Promise<ApiResult<string>> {
  const body = { ...browserOf(subscription), wording: PUSH_WORDING };
  return callAs(token, 'POST', `${PATH}/devices`, body, deviceId);
}

/** The site was opened here: keeps a device that is on. Never turns one on. */
export function confirmDevice(subscription: PushSubscription): Promise<ApiResult<string>> {
  return call('POST', `${PATH}/devices/confirm`, browserOf(subscription), deviceId);
}

export function removeDevice(id: string): Promise<ApiResult<true>> {
  return call('DELETE', `${PATH}/devices/${id}`, undefined, () => true as const);
}

/** Withdraws the consent and turns every device off. */
export function removeEveryDevice(): Promise<ApiResult<true>> {
  return call('DELETE', PATH, undefined, () => true as const);
}
