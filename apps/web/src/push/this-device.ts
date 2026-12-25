// This browser's part of the buyer's notifications: its push subscription, and what the API knows of
// it. The browser remembers nothing else: the API says which device it is when it confirms it.

import type { ApiResult } from '../account/customer-api.ts';
import { registerServiceWorker } from '../pwa/register-service-worker.tsx';
import { addDevice, confirmDevice, removeDevice } from './push-api.ts';

const NOT_FOUND = 'notifications.push-device-not-found';
/** A worker that does not start in this time counts as a failure, not as a spinner without end. */
const WORKER_MILLISECONDS = 10_000;
/** Signing out waits no longer than this for the browser to unsubscribe. */
const FORGET_MILLISECONDS = 2_000;

/** The promise, or null when it takes longer than `milliseconds`. */
async function within<T>(milliseconds: number, promise: Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), milliseconds);
  });
  try {
    return await Promise.race([promise, late]);
  } finally {
    clearTimeout(timer);
  }
}

async function subscriptionHere(): Promise<PushSubscription | null> {
  if (!('serviceWorker' in window.navigator) || !('PushManager' in window)) return null;
  const registration = await window.navigator.serviceWorker.getRegistration('/');
  return (await registration?.pushManager.getSubscription()) ?? null;
}

function hasKey(subscription: PushSubscription, publicKey: string): boolean {
  const key = subscription.options.applicationServerKey;
  // A browser that does not say is taken at its word; a wrong key shows at the push service.
  if (key === null) return true;
  const base64 = btoa(String.fromCharCode(...new Uint8Array(key)));
  const own = base64.replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
  return own === publicKey.replaceAll('=', '');
}

/** Subscribes this browser, replacing a subscription made with another key. */
async function subscribe(publicKey: string): Promise<PushSubscription> {
  if ((await registerServiceWorker()) === null) throw new Error('No service worker here.');
  const registration = await within(WORKER_MILLISECONDS, window.navigator.serviceWorker.ready);
  if (registration === null) throw new Error('The service worker did not start.');
  const { pushManager } = registration;
  const existing = await pushManager.getSubscription();
  if (existing !== null) {
    if (hasKey(existing, publicKey)) return existing;
    await existing.unsubscribe();
  }
  return pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey });
}

export type TurnOnProblem = 'dismissed' | 'denied' | 'limit' | 'browser' | 'unavailable';

export type TurnedOn =
  | { readonly kind: 'on'; readonly id: string }
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'problem'; readonly problem: TurnOnProblem };

function refused(result: Exclude<ApiResult<string>, { readonly kind: 'ok' }>): TurnedOn {
  if (result.kind === 'signed-out') return { kind: 'signed-out' };
  if (result.kind === 'invalid') {
    if (result.code === 'notifications.push-device-limit') {
      return { kind: 'problem', problem: 'limit' };
    }
    if (result.fields.some(({ code }) => code === 'push-service-unknown')) {
      return { kind: 'problem', problem: 'browser' };
    }
  }
  return { kind: 'problem', problem: 'unavailable' };
}

/**
 * Turns notifications on in this browser. Called from a click, and asks for permission before
 * anything else: Safari takes the question only while the click still counts.
 */
export async function turnOnHere(publicKey: string): Promise<TurnedOn> {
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
  const answer = await addDevice(subscription);
  if (answer.kind === 'ok') return { kind: 'on', id: answer.value };
  // The API does not know this browser: a subscription of its own would be of no use.
  await forgetHere();
  return refused(answer);
}

/** Turns this browser's device off; true also when it was off already. */
export async function turnOffHere(id: string): Promise<boolean> {
  const answer = await removeDevice(id);
  const off = answer.kind === 'ok' || (answer.kind === 'invalid' && answer.code === NOT_FOUND);
  if (off) await forgetHere();
  return off;
}

/** Ends this browser's subscription; the API is told apart from this. */
export async function forgetHere(): Promise<void> {
  try {
    await (await subscriptionHere())?.unsubscribe();
  } catch {
    // The API no longer sends to it, and the push service drops it in time.
  }
}

/** At sign-out: the API sends to no device whose session ended, so this never holds it up. */
export async function forgetAtSignOut(): Promise<void> {
  await within(FORGET_MILLISECONDS, forgetHere());
}

/**
 * Tells the API that the site was opened on this device, when it is subscribed, and answers the
 * device's id. One that was turned off elsewhere, or belongs to another customer of a shared
 * browser, ends its subscription and is never turned on again by itself. Any other refusal keeps
 * it: the Market's switch or the API may come back.
 */
export async function confirmHere(): Promise<string | null> {
  const subscription = await subscriptionHere();
  if (subscription === null) return null;
  const answer = await confirmDevice(subscription);
  if (answer.kind === 'ok') return answer.value;
  if (answer.kind === 'invalid' && answer.code === NOT_FOUND) await forgetHere();
  return null;
}
