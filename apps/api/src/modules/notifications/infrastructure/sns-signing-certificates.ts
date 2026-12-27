import { X509Certificate, type KeyObject } from 'node:crypto';

const TIMEOUT_MS = 5_000;
const MAX_BYTES = 16 * 1024;
const KEPT_CERTIFICATES = 4;
const KEPT_MS = 24 * 60 * 60 * 1000;
/** From here on a kept key is fetched anew while it still serves. */
const RENEWED_AFTER_MS = 12 * 60 * 60 * 1000;
const FAILURE_KEPT_MS = 60_000;
const FETCHES_PER_MINUTE = 5;
const MIN_RSA_BITS = 2048;

/** `fetch`, narrowed to what the messages of Amazon SNS need, so tests never reach a network. */
export type SnsFetch = (
  url: string,
  init: { readonly method: 'GET'; readonly redirect: 'error'; readonly signal: AbortSignal },
) => Promise<Response>;

/** At most `max` bytes of an answer; null for more, or for another status than 200. */
export async function boundedAnswer(
  fetchImpl: SnsFetch,
  url: string,
  max: number,
): Promise<string | null> {
  try {
    const response = await fetchImpl(url, {
      ...{ method: 'GET', redirect: 'error' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.status !== 200 || response.body === null) {
      await response.body?.cancel();
      return null;
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    const reader = (response.body as ReadableStream<Uint8Array>).getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks).toString('utf8');
      size += value.byteLength;
      if (size > max) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  }
}

interface Kept {
  readonly key: KeyObject;
  readonly until: number;
  readonly renewAt: number;
}

/**
 * The public keys Amazon SNS signs its messages with, fetched from Amazon's own address and kept for a
 * day, never past the certificate's end. The caller has checked the address. Fetches are few, whatever
 * anybody sends: five a minute, one at a time for one address, and an address that failed waits a
 * minute. The fifth is kept for an address that gave a good key before, and a key in use is renewed
 * long before it ends, so invented addresses cannot take Amazon's place. A failure never takes a good key away.
 */
export class SnsSigningCertificates {
  readonly #kept = new Map<string, Kept>();
  readonly #failed = new Map<string, number>();
  readonly #running = new Map<string, Promise<KeyObject | null>>();
  #fetches: number[] = [];

  constructor(
    private readonly fetchImpl: SnsFetch,
    private readonly now: () => number,
  ) {}

  /** Null: there is no usable key now. */
  keyAt(url: string): Promise<KeyObject | null> {
    const now = this.now();
    const kept = this.#kept.get(url);
    if (kept !== undefined && kept.until > now) {
      if (kept.renewAt <= now) void this.#started(url, now);
      return Promise.resolve(kept.key);
    }
    return this.#started(url, now);
  }

  #started(url: string, now: number): Promise<KeyObject | null> {
    const running = this.#running.get(url);
    if (running !== undefined) return running;
    if ((this.#failed.get(url) ?? 0) > now) return Promise.resolve(null);
    this.#fetches = this.#fetches.filter((at) => at > now - 60_000);
    const most = this.#kept.has(url) ? FETCHES_PER_MINUTE : FETCHES_PER_MINUTE - 1;
    if (this.#fetches.length >= most) return Promise.resolve(null);
    this.#fetches.push(now);
    const fetched = this.#fetch(url).finally(() => this.#running.delete(url));
    this.#running.set(url, fetched);
    return fetched;
  }

  async #fetch(url: string): Promise<KeyObject | null> {
    const pem = await boundedAnswer(this.fetchImpl, url, MAX_BYTES);
    const read = pem === null ? null : readCertificate(pem);
    const now = this.now();
    if (read === null || read.from > now || read.to <= now) {
      for (const [key, until] of this.#failed) if (until <= now) this.#failed.delete(key);
      this.#failed.set(url, now + FAILURE_KEPT_MS);
      return null;
    }
    this.#kept.delete(url);
    this.#kept.set(url, {
      key: read.key,
      until: Math.min(now + KEPT_MS, read.to),
      renewAt: now + RENEWED_AFTER_MS,
    });
    const [oldest] = this.#kept.keys();
    if (this.#kept.size > KEPT_CERTIFICATES && oldest !== undefined) this.#kept.delete(oldest);
    return read.key;
  }
}

function readCertificate(
  pem: string,
): { readonly key: KeyObject; readonly from: number; readonly to: number } | null {
  try {
    const certificate = new X509Certificate(pem);
    const { publicKey: key } = certificate;
    const bits = key.asymmetricKeyDetails?.modulusLength ?? 0;
    if (key.asymmetricKeyType !== 'rsa' || bits < MIN_RSA_BITS) return null;
    return { key, from: Date.parse(certificate.validFrom), to: Date.parse(certificate.validTo) };
  } catch {
    return null;
  }
}
