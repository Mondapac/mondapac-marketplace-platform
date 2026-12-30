// This browser's part of phone notifications: its push subscription, and which of the member's
// devices it is. The API keeps the device; the browser remembers only the device's id.

import { callApi, type ApiFailure } from '../api/client.ts';
import {
  PUSH_DEVICES_PATH,
  PUSH_PATH,
  pushDeviceOf,
  pushViewOf,
  type PushDevice,
  type PushView,
} from './types.ts';

export const WORKER_PATH = '/sw.js';
const STORED_ID = 'mp.seller.push.device';
/** A worker that does not start in this time counts as a failure, not as a spinner without end. */
const WORKER_MILLISECONDS = 10_000;
/** Signing out waits no longer than this for the browser to unsubscribe. */
const FORGET_MILLISECONDS = 2_000;

export function deviceIdHere(): string | null {
  try {
    return window.localStorage.getItem(STORED_ID);
  } catch {
    return null;
  }
}

function rememberDevice(id: string | null): void {
  try {
    if (id === null) window.localStorage.removeItem(STORED_ID);
    else window.localStorage.setItem(STORED_ID, id);
  } catch {
    // Blocked storage: the session's own device (`current`) stands in for it.
  }
}

/** The device of the list that is this browser, if it is still one of the member's. */
export function deviceHere(devices: readonly PushDevice[]): PushDevice | undefined {
  const id = deviceIdHere();
  return devices.find((device) => (id === null ? device.current : device.id === id));
}

export async function subscriptionHere(): Promise<PushSubscription | null> {
  if (!('serviceWorker' in window.navigator) || !('PushManager' in window)) return null;
  const registration = await window.navigator.serviceWorker.getRegistration('/');
  return (await registration?.pushManager.getSubscription()) ?? null;
}

const base64Url = (bytes: ArrayBuffer): string =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');

function hasKey(subscription: PushSubscription, publicKey: string): boolean {
  const key = subscription.options.applicationServerKey;
  // A browser that does not say is taken at its word; a wrong key shows at the push service.
  return key === null || base64Url(key) === publicKey.replaceAll('=', '');
}

async function activeWorker(): Promise<ServiceWorkerRegistration> {
  const { serviceWorker } = window.navigator;
  // Never from the HTTP cache: a new release's words reach the phone with its next push.
  const started = serviceWorker
    .register(WORKER_PATH, { scope: '/', updateViaCache: 'none' })
    .then(() => serviceWorker.ready);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error('The service worker did not start.')),
      WORKER_MILLISECONDS,
    );
  });
  try {
    return await Promise.race([started, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Fetches the worker again, whose words are in the member's language; a failure keeps the old one. */
export async function renewWorkerHere(): Promise<void> {
  if (!('serviceWorker' in window.navigator)) return;
  try {
    await (await window.navigator.serviceWorker.getRegistration('/'))?.update();
  } catch {
    // The next time the panel opens tries again.
  }
}

/** Subscribes this browser, replacing a subscription made with another key. */
async function subscribe(publicKey: string): Promise<PushSubscription> {
  const { pushManager } = await activeWorker();
  const existing = await pushManager.getSubscription();
  if (existing !== null) {
    if (hasKey(existing, publicKey)) return existing;
    await existing.unsubscribe();
  }
  return pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey });
}

type Registered =
  | { readonly kind: 'ok'; readonly device: PushDevice }
  | { readonly kind: 'failed'; readonly failure: ApiFailure };

/** Tells the API of this browser's subscription: turns the device on, or confirms it. */
async function register(subscription: PushSubscription, csrfToken: string): Promise<Registered> {
  const { endpoint, keys } = subscription.toJSON();
  const answer = await callApi<unknown>(
    'POST',
    PUSH_DEVICES_PATH,
    { endpoint, keys: { p256dh: keys?.['p256dh'], auth: keys?.['auth'] } },
    csrfToken,
  );
  if (!answer.ok) return { kind: 'failed', failure: answer.failure };
  const device = pushDeviceOf(answer.body);
  if (device === null) return { kind: 'failed', failure: { status: 502, code: 'malformed' } };
  rememberDevice(device.id);
  return { kind: 'ok', device };
}

export type TurnOnProblem =
  'dismissed' | 'denied' | 'limit' | 'browser' | 'unavailable' | 'denied-role' | 'signed-out';

export type TurnedOn =
  | { readonly kind: 'on'; readonly device: PushDevice }
  | { readonly kind: 'problem'; readonly problem: TurnOnProblem };

function problemOf({ status, code, details }: ApiFailure): TurnOnProblem {
  if (status === 401) return 'signed-out';
  if (code === 'notifications.push-device-limit') return 'limit';
  if (details?.fields?.some((field) => field.code === 'push-service-unknown')) return 'browser';
  return status === 403 && code.startsWith('access.') ? 'denied-role' : 'unavailable';
}

/**
 * Turns notifications on in this browser. Called from a click, and asks for permission before
 * anything else: Safari takes the question only while the click still counts.
 */
export async function turnOnHere(publicKey: string, csrfToken: string): Promise<TurnedOn> {
  const permission = await window.Notification.requestPermission();
  if (permission !== 'granted') {
    return { kind: 'problem', problem: permission === 'denied' ? 'denied' : 'dismissed' };
  }
  let subscription: PushSubscription;
  try {
    subscription = await subscribe(publicKey);
  } catch {
    // The browser has no push service (some private windows and Chromium builds), or it is down.
    return { kind: 'problem', problem: 'browser' };
  }
  const answer = await register(subscription, csrfToken);
  if (answer.kind === 'ok') {
    // A worker this browser had already may speak the language of the member before.
    void renewWorkerHere();
    return { kind: 'on', device: answer.device };
  }
  // The API does not know this browser: a subscription of its own would be of no use.
  await forgetHere();
  return { kind: 'problem', problem: problemOf(answer.failure) };
}

/** Ends this browser's subscription and forgets the device; the API is told apart from this. */
export async function forgetHere(): Promise<void> {
  rememberDevice(null);
  try {
    await (await subscriptionHere())?.unsubscribe();
  } catch {
    // The API no longer sends to it, and the push service drops it in time.
  }
}

/** At sign-out: the server deletes its side itself, so this never holds the sign-out up. */
export async function forgetAtSignOut(): Promise<void> {
  await Promise.race([
    forgetHere(),
    new Promise<void>((resolve) => setTimeout(resolve, FORGET_MILLISECONDS)),
  ]);
}

/** Turns one of the member's devices off. True also when it was already off. */
export async function turnOffDevice(id: string, csrfToken: string): Promise<boolean> {
  const answer = await callApi<unknown>(
    'DELETE',
    `${PUSH_DEVICES_PATH}/${id}`,
    undefined,
    csrfToken,
  );
  return answer.ok || answer.failure.status === 404;
}

export async function readPushView(): Promise<PushView | null> {
  const answer = await callApi<unknown>('GET', PUSH_PATH);
  return answer.ok ? pushViewOf(answer.body) : null;
}

/**
 * Each time the panel opens: a browser that is on confirms itself, which renews its 30 days and
 * ties it to this session. One the member turned off elsewhere, or that belongs to another member
 * of a shared device, ends its subscription instead; it is never turned on again by itself.
 */
export async function confirmHere(csrfToken: string): Promise<void> {
  const subscription = await subscriptionHere();
  if (subscription === null) return;
  const view = await readPushView();
  if (view === null || view.publicKey === null) return;
  const device = deviceHere(view.devices);
  if (device === undefined) {
    await forgetHere();
    return;
  }
  // The browser may have asked for the worker before the member signed in. Nothing waits for it.
  void renewWorkerHere();
  if (hasKey(subscription, view.publicKey)) {
    await register(subscription, csrfToken);
    return;
  }
  // The platform changed its key: the old subscription gets nothing any more.
  const renewed = await register(await subscribe(view.publicKey), csrfToken);
  if (renewed.kind === 'ok' && renewed.device.id !== device.id) {
    await turnOffDevice(device.id, csrfToken);
  }
}
