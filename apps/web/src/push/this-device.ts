// This browser's part of the buyer's notifications: its push subscription, and what the API knows of
// it. The browser remembers nothing else: the API says which device it is when it confirms it.

import { knownCsrfToken, type ApiResult } from '../account/customer-api.ts';
import { registerServiceWorker } from '../pwa/register-service-worker.tsx';
import { addDevice, confirmDevice, removeDevice, removeEveryDevice } from './push-api.ts';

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

let last: Promise<unknown> = Promise.resolve();

/**
 * One change of this browser's subscription after the other: a late answer to the opening of the
 * site must not end what the switch turned on meanwhile.
 */
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const next = last.then(work, work);
  last = next.catch(() => {});
  return next;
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
  /** Another session began on this browser since the page read its own. */
  | { readonly kind: 'session-changed' }
  | { readonly kind: 'problem'; readonly problem: TurnOnProblem };

function refused(result: Exclude<ApiResult<string>, { readonly kind: 'ok' }>): TurnedOn {
  if (result.kind === 'signed-out') return { kind: 'signed-out' };
  if (result.kind === 'invalid') {
    if (result.code === 'request.csrf') return { kind: 'session-changed' };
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
  // The session of the press: the questions below take time, and the consent is this buyer's only.
  const token = knownCsrfToken();
  const permission = await window.Notification.requestPermission();
  if (permission !== 'granted') {
    return { kind: 'problem', problem: permission === 'denied' ? 'denied' : 'dismissed' };
  }
  if (token === null) return { kind: 'session-changed' };
  return inTurn(async () => {
    let subscription: PushSubscription;
    try {
      subscription = await subscribe(publicKey);
    } catch {
      // The browser has no push service (some private windows and Chromium builds), or it is down.
      return { kind: 'problem', problem: 'browser' };
    }
    const answer = await addDevice(subscription, token);
    if (answer.kind === 'ok') return { kind: 'on', id: answer.value };
    // The API does not know this browser: a subscription of its own would be of no use.
    await forgetHere();
    return refused(answer);
  });
}

/** Turns this browser's device off; true also when it was off already. */
export function turnOffHere(id: string): Promise<boolean> {
  return inTurn(async () => {
    const answer = await removeDevice(id);
    const off = answer.kind === 'ok' || (answer.kind === 'invalid' && answer.code === NOT_FOUND);
    if (off) await forgetHere();
    return off;
  });
}

/** Turns every device of the buyer off and withdraws the consent. */
export function turnOffEverywhere(): Promise<boolean> {
  return inTurn(async () => {
    if ((await removeEveryDevice()).kind !== 'ok') return false;
    await forgetHere();
    return true;
  });
}

/**
 * Ends this browser's subscription, and closes the notifications still shown: the next person here
 * may be another customer. The API is told apart from this.
 */
async function forgetHere(): Promise<void> {
  try {
    const registration = await window.navigator.serviceWorker?.getRegistration('/');
    for (const shown of (await registration?.getNotifications?.()) ?? []) shown.close();
    await (await subscriptionHere())?.unsubscribe();
  } catch {
    // The API no longer sends to it, and the push service drops it in time.
  }
}

/** At sign-out: the API sends to no device whose session ended, so this never holds it up. */
export async function forgetAtSignOut(): Promise<void> {
  await within(FORGET_MILLISECONDS, forgetHere());
}

export type Confirmed =
  | { readonly kind: 'on'; readonly id: string }
  | { readonly kind: 'off' }
  /** Subscribed, and the API did not say whose it is: ask again later. */
  | { readonly kind: 'unanswered' };

/**
 * Tells the API that the site was opened on this device, when it is subscribed. One that was turned
 * off elsewhere, or belongs to another customer of a shared browser, ends its subscription and is
 * never turned on again by itself. Any other refusal keeps it: the Market's switch or the API may
 * come back.
 */
export function confirmHere(): Promise<Confirmed> {
  return inTurn(async (): Promise<Confirmed> => {
    const subscription = await subscriptionHere();
    if (subscription === null) return { kind: 'off' };
    const answer = await confirmDevice(subscription);
    if (answer.kind === 'ok') return { kind: 'on', id: answer.value };
    if (answer.kind !== 'invalid' || answer.code !== NOT_FOUND) return { kind: 'unanswered' };
    await forgetHere();
    return { kind: 'off' };
  }).catch(() => ({ kind: 'unanswered' }));
}
