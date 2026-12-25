import type { Id, Temporal } from '@mondapac/shared-kernel';

// Phone notifications for sellers (Web Push, panel sound phase 2): which push addresses are
// accepted, what is kept of a device and what a notification says. Pure: no clock, no I/O.

/** The most devices one member may turn on in a Market; the next one is refused. */
export const PUSH_DEVICES_PER_ACCOUNT = 10;

/** A device leaves this many days after the panel was last opened on it. */
export const PUSH_DEVICE_DAYS = 30;

/** An order older than this is no longer announced: the phone would ring about old news. */
export const PUSH_LATE_MINUTES = 15;

/** The longest push address accepted; the services use a few hundred characters. */
export const MAX_ENDPOINT_LENGTH = 2048;

/** The browsers' push services, by who runs them. */
export const PUSH_SERVICES = ['google', 'apple', 'mozilla', 'microsoft'] as const;
export type PushService = (typeof PUSH_SERVICES)[number];

/**
 * What became of one notification: `sent`, the push service took it; `gone`, the device can never
 * be reached (404, 410, an address no longer accepted, keys that do not encrypt), so its row goes;
 * `refused`, the service refused this request for a reason of ours (401, 403 and other 4xx), so a
 * retry would not help and the row stays; `failed`, worth another try (429, 5xx, no answer).
 */
export type PushOutcome = 'sent' | 'gone' | 'refused' | 'failed';

/**
 * The hosts of the push services, the only hosts a push address may name and the only hosts the
 * server ever posts to (Hassan: an address is client input, so anything else would let a caller aim
 * the server's requests, SSRF). Whole host names: Chrome, Edge on Android, Opera and Samsung (FCM),
 * Firefox (Mozilla), Safari and installed iPhone apps (Apple), Edge on Windows (WNS).
 */
const PUSH_HOSTS: Readonly<Record<PushService, RegExp>> = {
  google: /^fcm\.googleapis\.com$/,
  mozilla: /^(?:[a-z0-9-]+\.)+push\.services\.mozilla\.com$/,
  apple: /^(?:[a-z0-9-]+\.)+push\.apple\.com$/,
  microsoft: /^(?:[a-z0-9-]+\.)+notify\.windows\.com$/,
};

const serviceOfHost = (hostname: string): PushService | null =>
  PUSH_SERVICES.find((service) => PUSH_HOSTS[service].test(hostname)) ?? null;

/** The push service of an address, or null when {@link pushEndpointOf} does not accept it. */
export function pushServiceOf(value: unknown): PushService | null {
  const endpoint = pushEndpointOf(value);
  return endpoint === null ? null : serviceOfHost(new URL(endpoint).hostname);
}

/**
 * The push address, normalised, or null when it is not an `https` URL of a known push service on
 * the default port, without a user, a password or a fragment. Asked when a device is registered and
 * again before every request.
 */
export function pushEndpointOf(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > MAX_ENDPOINT_LENGTH) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (
    url.protocol !== 'https:' ||
    url.port !== '' ||
    url.username !== '' ||
    url.password !== '' ||
    url.hash !== '' ||
    serviceOfHost(url.hostname) === null ||
    url.href.length > MAX_ENDPOINT_LENGTH
  ) {
    return null;
  }
  return url.href;
}

/** What a browser hands out for one device (`PushSubscription.toJSON()`). A capability: secret. */
export interface PushSubscriptionData {
  readonly endpoint: string;
  /** The browser's P-256 public key: 65 bytes, base64url without padding. */
  readonly p256dh: string;
  /** The shared authentication secret: 16 bytes, base64url without padding. */
  readonly auth: string;
}

/** An uncompressed point starts with the byte 4, so its base64url starts with `B`. */
const P256DH = /^B[A-Za-z0-9_-]{86}$/;
const AUTH = /^[A-Za-z0-9_-]{22}$/;

export interface PushFieldError {
  readonly path: string;
  readonly code: 'invalid' | 'push-service-unknown';
}

/** The checked subscription of a request, or every field that is wrong. Never repeats a value. */
export function parsePushSubscription(input: {
  readonly endpoint: unknown;
  readonly keys: unknown;
}):
  | { readonly ok: true; readonly value: PushSubscriptionData }
  | { readonly ok: false; readonly fields: readonly PushFieldError[] } {
  const keys = (typeof input.keys === 'object' && input.keys !== null ? input.keys : {}) as Record<
    string,
    unknown
  >;
  const endpoint = pushEndpointOf(input.endpoint);
  const { p256dh, auth } = keys;
  const fields: PushFieldError[] = [];
  if (endpoint === null) fields.push({ path: 'endpoint', code: 'push-service-unknown' });
  if (typeof p256dh !== 'string' || !P256DH.test(p256dh)) {
    fields.push({ path: 'keys.p256dh', code: 'invalid' });
  }
  if (typeof auth !== 'string' || !AUTH.test(auth)) {
    fields.push({ path: 'keys.auth', code: 'invalid' });
  }
  if (fields.length > 0) return { ok: false, fields };
  return {
    ok: true,
    value: { endpoint: endpoint!, p256dh: p256dh as string, auth: auth as string },
  };
}

/** A device a member turned notifications on for. `sealed` is unreadable without the member's key. */
export interface PushDevice {
  readonly id: Id<'PushDevice'>;
  readonly accountId: Id<'Account'>;
  readonly sellerId: Id<'Seller'>;
  /** The session it was turned on, or last confirmed, with: it ends with that session's sign-out. */
  readonly sessionId: Id<'Session'>;
  readonly sealed: string;
  /** `chrome.android`; null when unknown. */
  readonly device: string | null;
  readonly createdAt: Temporal.Instant;
  readonly renewedAt: Temporal.Instant;
  readonly lastSentAt: Temporal.Instant | null;
  readonly lastEventId: string | null;
}

/** `new-order`: an order arrived. `answer-soon`: one is still unanswered close to its deadline. */
export const PUSH_KINDS = ['new-order', 'answer-soon'] as const;
export type PushKind = (typeof PUSH_KINDS)[number];

/**
 * All a notification carries: its kind and how many orders wait for an answer. No order, customer,
 * address, product or amount, and no text: the panel's service worker writes that in its own words.
 */
export interface PushMessage {
  /** The version of this shape. */
  readonly v: 1;
  readonly kind: PushKind;
  readonly waiting: number;
}

/**
 * A marketing notification to a customer (marketing plan PR 5.5): the admin's own words and the
 * campaign link a tap opens. Nothing about the customer, nor why they get it.
 */
export interface CampaignPushMessage {
  /** The version of this shape. */
  readonly v: 1;
  readonly kind: 'campaign';
  readonly title: string;
  readonly body: string;
  /** `/go/<slug>`: a path, so the service worker opens its own site only. */
  readonly path: string;
  /** The language of the texts, for their direction and the notification's own buttons. */
  readonly language: string;
}

/** How a push service treats a notification it cannot hand over at once (RFC 8030). */
export interface PushDelivery {
  /** How long it is kept for a device that is off. */
  readonly ttlSeconds: number;
  /** At most 32 characters of base64url: a newer one replaces an undelivered older one. */
  readonly topic: string;
  readonly urgency: 'normal' | 'high';
}
