import { Logger } from '@nestjs/common';
import { generateRequestDetails } from 'web-push';
import type { PushTransport } from '../application/ports/push-devices';
import {
  pushEndpointOf,
  type CampaignPushMessage,
  type PushDelivery,
  type PushMessage,
  type PushOutcome,
  type PushSubscriptionData,
} from '../domain/push-device';

/** `fetch`, narrowed to what the transport uses, so tests can answer from a server of their own. */
export type PushFetch = (
  url: string,
  init: {
    method: 'POST';
    headers: Record<string, string>;
    body: Uint8Array<ArrayBuffer>;
    signal: AbortSignal;
    redirect: 'manual';
  },
) => Promise<{ readonly status: number; readonly body: ReadableStream<Uint8Array> | null }>;

/** One request may take this long: the sender's budget counts on it. */
export const PUSH_TIMEOUT_MS = 4_000;

/** How long a push service keeps it for a phone that is off: later the news is old. */
export const PUSH_TTL_SECONDS = 30 * 60;

/** A newer notification replaces an undelivered older one: the count in it is the current one. */
export const PUSH_TOPIC = 'orders';

const ORDER_DELIVERY: PushDelivery = {
  ttlSeconds: PUSH_TTL_SECONDS,
  topic: PUSH_TOPIC,
  urgency: 'high',
};

export interface VapidSettings {
  readonly publicKey: string;
  readonly privateKey: string;
  readonly subject: string;
}

/**
 * {@link PushTransport} over the Web Push protocol (RFC 8030), with the payload encrypted for the
 * browser (RFC 8291) and the platform named by its VAPID key (RFC 8292), both by the `web-push`
 * library; the request itself is ours. The address is checked against the known push services again
 * before every request, and a redirect is never followed, so the server posts nowhere else (Hassan,
 * SSRF). No answer body is read. Logs the service's host and a status only.
 */
export class WebPushTransport implements PushTransport {
  readonly #logger = new Logger('WebPushTransport');

  constructor(
    private readonly vapid: VapidSettings | null,
    private readonly fetchFn: PushFetch = (url, init) => fetch(url, init),
    private readonly timeoutMs = PUSH_TIMEOUT_MS,
  ) {}

  get publicKey(): string | null {
    return this.vapid?.publicKey ?? null;
  }

  async send(
    subscription: PushSubscriptionData,
    message: PushMessage | CampaignPushMessage,
    delivery: PushDelivery = ORDER_DELIVERY,
  ): Promise<PushOutcome> {
    if (this.vapid === null) return 'refused';
    const endpoint = pushEndpointOf(subscription.endpoint);
    if (endpoint === null) return 'gone';
    const service = new URL(endpoint).hostname;

    let request: ReturnType<typeof generateRequestDetails>;
    try {
      request = generateRequestDetails(
        { endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } },
        JSON.stringify(message),
        {
          vapidDetails: { ...this.vapid },
          TTL: delivery.ttlSeconds,
          urgency: delivery.urgency,
          topic: delivery.topic,
          contentEncoding: 'aes128gcm',
        },
      );
    } catch {
      // The browser's key is no point of the curve: nothing can ever be encrypted for it. The
      // error is not logged, it may quote a value.
      this.#logger.warn({ msg: 'notifications.push-not-encryptable', service });
      return 'gone';
    }
    const headers = Object.fromEntries(
      Object.entries(request.headers)
        // `fetch` sets the length from the body.
        .filter(([name]) => name.toLowerCase() !== 'content-length')
        .map(([name, value]) => [name, String(value)]),
    );
    try {
      const answer = await this.fetchFn(endpoint, {
        method: 'POST',
        headers,
        body: new Uint8Array(request.body ?? []),
        signal: AbortSignal.timeout(this.timeoutMs),
        redirect: 'manual',
      });
      await answer.body?.cancel().catch(() => undefined);
      const outcome = outcomeOf(answer.status);
      if (outcome !== 'sent') {
        this.#logger.warn({
          msg: 'notifications.push-not-taken',
          service,
          status: answer.status,
          outcome,
        });
      }
      return outcome;
    } catch (error) {
      // The name only (`TimeoutError`, `TypeError`): a message could hold the address.
      this.#logger.warn({
        msg: 'notifications.push-no-answer',
        service,
        error: error instanceof Error ? error.name : 'unknown',
      });
      return 'failed';
    }
  }
}

/** RFC 8030 5 and 7.3: 2xx is taken, 404 and 410 mean the subscription is over. */
export function outcomeOf(status: number): PushOutcome {
  if (status >= 200 && status < 300) return 'sent';
  if (status === 404 || status === 410) return 'gone';
  if (status === 408 || status === 429 || status >= 500) return 'failed';
  return 'refused';
}
